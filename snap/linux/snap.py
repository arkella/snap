#!/usr/bin/python3
"""GTK 4 shell for Snap's shared web interface."""
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
import json
from pathlib import Path
import secrets
import sys
import tempfile
from urllib.parse import urlsplit

import gi
gi.require_version("Gdk", "4.0")
gi.require_version("Gtk", "4.0")
gi.require_version("WebKit", "6.0")
from gi.repository import Gdk, Gio, GLib, Gtk, WebKit
from cloud import HOSTS, SITE, allowed, metadata, profile

ID = "io.github.snapmusic.Snap"
UI = Path(__file__).resolve().parent / "ui"
if not UI.exists():
    UI = UI.parent.parent / "ui"
ORIGIN = "snap://localhost"
HOME = ORIGIN + "/index.html"
CSP = ("default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; "
       "img-src 'self' blob: data: https://*.sndcdn.com; media-src 'self' blob: https://*.sndcdn.com "
       "https://*.soundcloud.cloud https://*.soundcloud.com; frame-src https://w.soundcloud.com; "
       "connect-src 'self' https://*.sndcdn.com https://*.soundcloud.cloud https://*.soundcloud.com; "
       "worker-src 'self' blob:; base-uri 'none'; object-src 'none'")
MIME = {".html": "text/html; charset=utf-8", ".woff2": "font/woff2", ".js": "text/javascript",
        ".css": "text/css", ".ico": "image/x-icon", ".svg": "image/svg+xml", ".json": "application/json"}
EVENTS = {"ready", "pause", "finish", "error", "playProgress", "getDuration", "snapAudio", "captionChunk", "liked"}
SMOKE = "--smoke-test" in sys.argv


@lru_cache(None)
def source(name):
    return (UI / name).read_text(encoding="utf-8").replace("https://snap.localhost", ORIGIN)


def inject(manager, code, frames=WebKit.UserContentInjectedFrames.TOP_FRAME):
    manager.add_script(WebKit.UserScript.new(code, frames, WebKit.UserScriptInjectionTime.START, None, None))


def evaluate(view, code):
    view.evaluate_javascript(code, -1, None, None, None, None, None)


def bridge(secret):
    return ("Object.defineProperty(window,'ipc',{value:{captions:false,postMessage(s){"
            "window.webkit.messageHandlers.snap.postMessage(" + json.dumps(secret) + "+s)}}});\n")


class Snap(Gtk.Application):
    def __init__(self):
        super().__init__(application_id=ID, flags=Gio.ApplicationFlags.NON_UNIQUE if SMOKE else Gio.ApplicationFlags.FLAGS_NONE)
        self.jobs = {}
        self.pool = ThreadPoolExecutor(max_workers=5)
        self.files = {}
        self.temp = tempfile.TemporaryDirectory()
        self.window = None
        self.failed = SMOKE

    def serve(self, request):
        url = urlsplit(request.get_uri())
        path = url.path.lstrip("/")
        mime = MIME.get(Path(path).suffix, "application/octet-stream")
        if url.netloc != "localhost" or request.get_web_view() != self.main:
            data = b""
        elif path == "index.html":
            html = source(path).replace("<!--snap-icons-->", source("icons.svg").replace('id="', 'id="snap-i-'))
            policy = '<meta http-equiv="Content-Security-Policy" content="' + CSP + '">'
            data = html.replace("<head>", "<head>" + policy).encode()
        elif path in self.files:
            file = self.files.pop(path)
            stream = Gio.File.new_for_path(str(file)).read(None)
            request.finish(stream, file.stat().st_size, mime)
            file.unlink()
            return
        elif path == "profile.js":
            data = source(path).replace("Windows x64", "Linux").encode()
        elif Path(path).name == path and (UI / path).is_file():
            data = (UI / path).read_bytes()
        else:
            data = b""
        request.finish(Gio.MemoryInputStream.new_from_bytes(GLib.Bytes.new(data)), len(data), mime)

    def do_activate(self):
        if self.window:
            self.window.present()
            return
        ctx = WebKit.WebContext.get_default()
        ctx.register_uri_scheme("snap", self.serve)
        security = ctx.get_security_manager()
        security.register_uri_scheme_as_secure("snap")
        security.register_uri_scheme_as_cors_enabled("snap")
        root = Path(GLib.get_user_data_dir()) / ID
        cache = Path(GLib.get_user_cache_dir()) / ID
        if SMOKE:
            root, cache = Path(self.temp.name) / "data", Path(self.temp.name) / "cache"
        root.mkdir(parents=True, exist_ok=True)
        cache.mkdir(parents=True, exist_ok=True)
        self.sites = WebKit.NetworkSession.new(str(root / "soundcloud"), str(cache / "soundcloud"))
        self.sites.get_cookie_manager().set_persistent_storage(str(root / "cookies.db"), WebKit.CookiePersistentStorage.SQLITE)
        self.sites.connect("download-started", self.download)
        self.window = Gtk.ApplicationWindow(application=self, title="snap.", decorated=False)
        self.window.set_default_size(1340, 840)
        self.window.set_size_request(900, 600)
        self.window.set_icon_name(ID)
        self.stack = Gtk.Overlay()
        self.window.set_child(self.stack)
        self.back = Gtk.Overlay()
        self.stack.set_child(self.back)
        self.secret = secrets.token_hex(32)
        local = WebKit.NetworkSession.new(str(root / "ui"), str(cache / "ui"))
        local.connect("download-started", self.export_file)
        self.main = self.view(self.message, local)
        self.filter = None
        store = WebKit.UserContentFilterStore.new(str(cache / "filters"))
        domains = ("doubleclick.net googlesyndication.com googleadservices.com adnxs.com ads.soundcloud.com "
                   "ads-api.soundcloud.com adswizz.com adservice.google.com adform.net adsrvr.org "
                   "smartadserver.com amazon-adsystem.com moatads.com imasdk.googleapis.com")
        rules = [{"trigger": {"url-filter": ".*", "if-domain": ["*" + d for d in domains.split()]},
                  "action": {"type": "block"}}]
        store.save("snap-ads", GLib.Bytes.new(json.dumps(rules).encode()), None, self.filter_ready)
        manager = self.main.get_user_content_manager()
        init = "if(location.href===" + json.dumps(HOME) + "){" + bridge(self.secret)
        if SMOKE:
            init += """
                const log = text => window.ipc.postMessage(JSON.stringify({op:'test',text}));
                addEventListener('error', e => log('Error: '+e.message+' '+e.filename+':'+e.lineno));
                addEventListener('unhandledrejection', e => log('Rejected: '+e.reason));
                addEventListener('DOMContentLoaded',()=>log('DOM '+location.origin));
                addEventListener('snap-entry',()=>{
                  log('ENTRY '+document.querySelectorAll('symbol').length);
                  canPrefetch=()=>false;
                  setTimeout(()=>{
                    const button=document.querySelector('#enter');
                    if(!document.querySelector('#welcome').hidden && button.onclick && !button.disabled){
                      log('LOGIN');
                      button.click();
                    }
                  },100);
                });
                addEventListener('snap-ready',()=>setTimeout(()=>log(document.querySelector('#main').childElementCount && me?.handle==='snap-offline-test' ? 'READY' : 'EMPTY'),500));
                setTimeout(()=>log('NOTE '+document.querySelector('#entryNote')?.textContent),8000);
            """
            GLib.timeout_add_seconds(130, self.quit)
            self.main.connect("web-process-terminated", lambda v, e: print("TERMINATED", e))
            self.main.connect("load-changed", lambda v, e: print("LOAD", e))
        inject(manager, init + "}")
        widget = "if(window!==top && location.origin==='https://w.soundcloud.com'){\n"
        inject(manager, widget + source("dsp.js") + "\n" + source("widget.js") + "\n}",
               WebKit.UserContentInjectedFrames.ALL_FRAMES)
        self.main.connect("decide-policy", self.policy)
        self.stack.add_overlay(self.main)
        self.main.set_hexpand(True)
        self.main.set_vexpand(True)
        self.window.maximize()
        self.window.present()
        self.main.load_uri(HOME)

    def filter_ready(self, store, result):
        try:
            self.filter = store.save_finish(result)
            self.main.get_user_content_manager().add_filter(self.filter)
        except GLib.Error as error:
            print("WebKit filter:", error, file=sys.stderr)

    def view(self, callback, session):
        manager = WebKit.UserContentManager()
        manager.register_script_message_handler("snap", None)
        manager.connect("script-message-received::snap", callback)
        view = WebKit.WebView(network_session=session, user_content_manager=manager)
        view.get_settings().set_media_playback_requires_user_gesture(False)
        color = Gdk.RGBA()
        color.parse("#0e0c0e")
        view.set_background_color(color)
        return view

    def policy(self, view, decision, kind):
        if kind != WebKit.PolicyDecisionType.NAVIGATION_ACTION:
            return False
        url = decision.get_navigation_action().get_request().get_uri()
        if url in ("about:blank", HOME) or allowed(url, {"w.soundcloud.com"}):
            return False
        decision.ignore()
        return True

    def reply(self, key, value=None, error=None):
        evaluate(self.main, "window.receive(..." + json.dumps([key, value, error]) + ")")

    def message(self, manager, value):
        raw = value.to_string()
        if self.main.get_uri() != HOME or not raw.startswith(self.secret):
            return
        msg = json.loads(raw[len(self.secret):])
        op, args, key = msg["op"], msg.get("args", {}), msg.get("id")
        if SMOKE and op == "test":
            print(msg["text"], flush=True)
            if msg["text"] == "READY":
                self.failed = False
                self.quit()
            return
        try:
            if op.startswith("win:"):
                self.control(op[4:])
            elif op.startswith("browser"):
                self.browser(op, args, key)
            elif op in {"publicItems", "search", "publicProfile", "playCount", "meta", "lyrics"} and not SMOKE:
                def finish(future):
                    if future.exception():
                        GLib.idle_add(self.reply, key, None, "SoundCloud · " + type(future.exception()).__name__)
                    else:
                        GLib.idle_add(self.reply, key, future.result())
                self.pool.submit(metadata, op, args).add_done_callback(finish)
            else:
                self.reply(key, None, "Недоступно в Linux · " + op)
        except Exception as exc:
            print(op, type(exc).__name__, file=sys.stderr)
            if SMOKE:
                raise
            self.reply(key, None, "SoundCloud · " + type(exc).__name__)

    def control(self, cmd):
        win = self.window
        if cmd == "exit":
            self.quit()
        elif cmd == "max":
            win.unmaximize() if win.is_maximized() else win.maximize()
        elif cmd == "min":
            win.minimize()
        elif cmd == "full":
            win.unfullscreen() if win.is_fullscreen() else win.fullscreen()
        elif cmd == "drag":
            pointer = win.get_display().get_default_seat().get_pointer()
            surface = win.get_surface()
            ok, x, y, _ = surface.get_device_position(pointer)
            if ok:
                surface.begin_move(pointer, 1, x, y, Gdk.CURRENT_TIME)


    def browser(self, op, args, key):
        if op == "browserTransport":
            player = self.jobs.get(args["target"])
            if player and player["op"] == "browserPlayer":
                cmd = args["command"]
                if cmd["method"] == "play":
                    for job in self.jobs.values():
                        if job["op"] == "browserPlayer":
                            job["view"].set_is_muted(job != player)
                elif cmd["method"] == "pause":
                    player["view"].set_is_muted(True)
                evaluate(player["view"], "window.snapTransport?.(" + json.dumps(cmd) + ")")
            return self.reply(key)
        if op == "browserBounds":
            return self.reply(key)
        if op == "browserClose":
            target = args.get("target")
            if target is None:
                target = next((k for k, job in self.jobs.items() if job["window"]), None)
            self.close(target)
            return self.reply(key)
        if op == "browserClear":
            for k in list(self.jobs):
                self.close(k)
            def cleared(manager, result):
                try:
                    manager.clear_finish(result)
                    self.reply(key, True)
                except GLib.Error:
                    self.reply(key, None, "Ошибка очистки сессии")
            self.sites.get_website_data_manager().clear(WebKit.WebsiteDataTypes.ALL, 0, None, cleared)
            return
        if op not in ("browserLogin", "browserProbe", "browserOpen", "browserScan", "browserTask", "browserPlayer"):
            raise ValueError("Invalid browser operation")
        url = SITE + "/you/likes" if op in ("browserLogin", "browserProbe") else args["url"]
        if not allowed(url) or len(self.jobs) >= 10 or (SMOKE and op != "browserLogin"):
            raise ValueError("Unavailable")
        visible = op in ("browserLogin", "browserOpen")
        secret = secrets.token_hex(24)
        view = self.view(lambda m, v: self.report(key, secret, v.to_string()), self.sites)
        if self.filter and op != "browserLogin":
            view.get_user_content_manager().add_filter(self.filter)
        view.set_is_muted(not visible)
        view.connect("load-failed", lambda v, e, u, err: self.load_failed(key, err))
        view.connect("web-process-terminated", lambda v, e: self.close(key, None, "SoundCloud · WebKit"))
        window = None
        if visible:
            window = Gtk.Window(title="SoundCloud", transient_for=self.window, modal=True,
                                default_width=620 if op == "browserLogin" else 1150, default_height=760)
            window.set_child(view)
            window.connect("close-request", lambda w: self.close(key) or True)
            if op == "browserLogin":
                view.connect("create", self.popup, window)
                view.get_settings().set_javascript_can_open_windows_automatically(True)
        else:
            self.back.add_overlay(view)
            view.set_can_target(False)
            view.set_focusable(False)
        self.jobs[key] = dict(view=view, window=window, op=op, task=args.get("type"))
        if op != "browserOpen":
            script = ("(()=>{if(location.origin!=='https://soundcloud.com')return;\n" + bridge(secret)
                      + "const mode=" + json.dumps(op) + ", expected=" + json.dumps(args.get("expected")) + ";\n"
                      + source("browser.js") + "\n")
            if op in ("browserTask", "browserPlayer"):
                script += "const job=JSON.parse(" + json.dumps(json.dumps(args)) + ");\n"
                if op == "browserPlayer":
                    script += "const guestQA=false;\n" + source("dsp.js") + "\n" + source("widget.js") + "\n"
                script += source("site-actions.js") + "\n"
                if op == "browserPlayer":
                    script += source("site-player.js")
                else:
                    script += r"""
                    if ((job.type==='messages' && location.pathname.startsWith('/messages/')) ||
                        location.pathname.replace(/%3A/ig,':').replace(/\/$/,'')===new URL(job.url).pathname.replace(/\/$/,'')) {
                        siteAction(job).then(r=>window.ipc.postMessage(JSON.stringify(r)))
                          .catch(e=>window.ipc.postMessage(JSON.stringify({error:e.message.slice(0,200)})));
                    }
                    """
            inject(view.get_user_content_manager(), script + "\n})()")
        if window:
            window.present()
        if SMOKE:
            view.load_html('<div class="header__userNavItem"><a href="/snap-offline-test">Test</a></div>', url)
        else:
            view.load_uri(url)

    def popup(self, view, action, parent):
        url = action.get_request().get_uri()
        providers = HOSTS | {"accounts.google.com", "appleid.apple.com", "facebook.com", "www.facebook.com"}
        if url != "about:blank" and not allowed(url, providers):
            return None
        popup = WebKit.WebView(related_view=view, user_content_manager=WebKit.UserContentManager())
        window = Gtk.Window(title="SoundCloud", transient_for=parent, modal=True, destroy_with_parent=True,
                            default_width=600, default_height=720)
        window.set_child(popup)
        popup.connect("close", lambda v: window.destroy())
        window.present()
        return popup

    def load_failed(self, key, error):
        if not error.matches(WebKit.network_error_quark(), WebKit.NetworkError.CANCELLED):
            GLib.idle_add(self.close, key, None, "SoundCloud · " + str(error.code))
        return False

    def close(self, key, result=None, error=None):
        job = self.jobs.pop(key, None)
        if not job:
            return
        view = job["view"]
        view.set_is_muted(True)
        view.stop_loading()
        if job["window"]:
            job["window"].destroy()
            self.main.grab_focus()
        else:
            self.back.remove_overlay(view)
        self.reply(key, result, error)

    def report(self, key, secret, raw):
        job = self.jobs.get(key)
        if not job or not raw.startswith(secret) or len(raw) > 4000000:
            return
        if urlsplit(job["view"].get_uri() or "").netloc != "soundcloud.com":
            return
        text = raw[len(secret):]
        op = job["op"]
        try:
            if op == "browserPlayer":
                event = json.loads(text)
                if len(text) < 900000 and event.get("method") in EVENTS:
                    evaluate(self.main, "window.snapPlayerEvent?.(" + str(key) + "," + json.dumps(event) + ")")
                return
            if op == "browserTask":
                result = json.loads(text)
                if not (result.get("done") or isinstance(result.get("items"), list) or result.get("error")):
                    result = {"failed": True}
            elif text in ("signed-out", "failed"):
                result = {"signedOut" if text == "signed-out" else "failed": True}
            else:
                result = profile(json.loads(text.removeprefix("preview:")))
                if op == "browserScan" and text.startswith("preview:"):
                    evaluate(self.main, "window.snapPreview?.(" + str(key) + "," + json.dumps(result) + ")")
                    return
        except (ValueError, KeyError, TypeError, AttributeError):
            result = {"failed": True}
        GLib.idle_add(self.close, key, result)

    def export_file(self, session, download):
        # The portal grants access to the selected file only.
        if download.get_web_view() != self.main or not download.get_request().get_uri().startswith("blob:" + ORIGIN + "/"):
            download.cancel()
            return
        def destination(dl, filename):
            dialog = Gtk.FileDialog(initial_name=Path(filename).name)
            def chosen(dialog, result):
                try:
                    path = dialog.save_finish(result).get_path()
                    if not path:
                        dl.cancel()
                        return
                    dl.set_allow_overwrite(True)
                    dl.set_destination(path)
                except GLib.Error:
                    dl.cancel()
            dialog.save(self.window, None, chosen)
            return True
        download.connect("decide-destination", destination)

    def download(self, session, download):
        # Only the official artist-enabled download action can create a transfer.
        view = download.get_web_view()
        key = next((k for k, j in self.jobs.items() if j["view"] == view and j["op"] == "browserTask"
                    and j["task"] == "download"), None)
        if key is None:
            download.cancel()
            return
        self.jobs[key]["task"] = None
        token = secrets.token_hex(16)
        file = Path(self.temp.name) / token
        def destination(dl, filename):
            url = urlsplit(dl.get_request().get_uri())
            host = url.hostname or ""
            if (url.scheme != "https" or not (host == "soundcloud.com" or host.endswith(
                    (".soundcloud.com", ".sndcdn.com", ".soundcloud.cloud"))) or
                    Path(filename).suffix.lower()[1:] not in "wav mp3 aac m4a ogg flac opus webm aif aiff".split()):
                dl.cancel()
            else:
                dl.set_destination(str(file))
            return True
        def finished(dl):
            if key in self.jobs and file.exists() and 0 < file.stat().st_size <= 268435456:
                self.files["transfer/" + token] = file
                self.close(key, dict(done=True, file=token))
            else:
                file.unlink(missing_ok=True)
                self.close(key, dict(failed=True))
        download.connect("decide-destination", destination)
        download.connect("failed", lambda dl, e: self.close(key, dict(failed=True)))
        download.connect("finished", finished)

if __name__ == "__main__":
    app = Snap()
    status = app.run([sys.argv[0]])
    app.pool.shutdown(wait=False, cancel_futures=True)
    app.temp.cleanup()
    sys.exit(status or int(app.failed))
