#![cfg_attr(not(any(test, debug_assertions)), windows_subsystem = "windows")]
mod auth;
mod browser;
mod cloud;
mod speech;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    borrow::Cow,
    path::PathBuf,
    sync::{Arc, Mutex, mpsc},
    thread,
};
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    window::WindowBuilder,
};
use wry::{
    WebContext, WebViewBuilder, WebViewBuilderExtWindows,
    http::Response,
};
type R<T> = Result<T, Box<dyn std::error::Error>>;
fn bad<T>(s: &str) -> R<T> {
    Err(s.to_string().into())
}
fn read_json(mut res: ureq::http::Response<ureq::Body>) -> R<Value> {
    Ok(res.body_mut().with_config().limit(16_000_000).read_json()?)
}
fn dir() -> PathBuf {
    if cfg!(any(test, feature = "qa")) {
        return std::env::current_dir().unwrap().join("target/snap-qa");
    }
    PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap()).join("SnapSoundcloud")
}
#[derive(Deserialize)]
struct Message {
    id: u64,
    op: String,
    #[serde(default)]
    args: Value,
}
enum Ui {
    Browser(Message),
    BrowserResult(u64, Value),
    Command(String),
    Reply(String),
}
fn resource(path: &str) -> Response<Cow<'static, [u8]>> {
    if let Some(key) = path
        .strip_prefix("/transfer/")
        .filter(|s| s.len() == 32 && s.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        let file = dir().join("transfers").join(key);
        if file
            .metadata()
            .is_ok_and(|m| m.is_file() && m.len() <= 150_000_000)
        {
            if let Ok(data) = std::fs::read(&file) {
                let _ = std::fs::remove_file(file);
                return Response::builder()
                    .header("Content-Type", "application/octet-stream")
                    .header("Cache-Control", "no-store")
                    .header("X-Content-Type-Options", "nosniff")
                    .body(Cow::Owned(data))
                    .unwrap();
            }
        }
        let _ = std::fs::remove_file(file);
    }
    macro_rules! assets{
        ($($name:literal : $kind:literal),*)=>{match path{
            $(concat!("/",$name)=>($kind,include_bytes!(concat!("../ui/",$name)).as_slice()),)*
            _=>("text/plain",&b""[..])
        }};
    }
    let (mime, bytes) = assets!("locale.js":"text/javascript","preload.js":"text/javascript","artists.js":"text/javascript","artists.css":"text/css","snap.ico":"image/x-icon","index.html":"text/html; charset=utf-8","style.css":"text/css","playlists.js":"text/javascript","playlists.css":"text/css","app.js":"text/javascript","account.js":"text/javascript","account.css":"text/css","sound.js":"text/javascript","dsp.js":"text/javascript","wave.css":"text/css","wave.js":"text/javascript","network.js":"text/javascript","network.css":"text/css","profile.js":"text/javascript","studio.js":"text/javascript","hls.js":"text/javascript","icons.svg":"image/svg+xml","start.json":"application/json","latin.woff2":"font/woff2","cyrillic.woff2":"font/woff2","title.woff2":"font/woff2");
    let contents = if path == "/index.html" {
        Cow::Owned(
            include_str!("../ui/index.html")
                .replace(
                    "<!--snap-icons-->",
                    &include_str!("../ui/icons.svg").replace("id=\"", "id=\"snap-i-"),
                )
                .into_bytes(),
        )
    } else {
        Cow::Borrowed(bytes)
    };
    Response::builder().status(if bytes.is_empty(){404}else{200}).header("Content-Type",mime)
     .header("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' blob: data: https://*.sndcdn.com; media-src 'self' blob: https://*.sndcdn.com https://*.soundcloud.cloud https://*.soundcloud.com; frame-src https://w.soundcloud.com; connect-src 'self' https://*.sndcdn.com https://*.soundcloud.cloud https://*.soundcloud.com; worker-src 'self' blob:; base-uri 'none'; object-src 'none'")
     .body(contents).unwrap()
}
fn main() -> R<()> {
    std::fs::create_dir_all(dir())?;
    let event_loop = EventLoopBuilder::<Ui>::with_user_event().build();
    let startup_check = std::env::args_os().any(|a| a == "--check-startup");
    use tao::platform::windows::{IconExtWindows, WindowBuilderExtWindows};
    let icon = tao::window::Icon::from_resource(1, None).ok();
    let window = WindowBuilder::new()
        .with_taskbar_icon(icon.clone())
        .with_window_icon(icon)
        .with_title("snap.")
        .with_inner_size(LogicalSize::new(1450, 860))
        .with_min_inner_size(LogicalSize::new(900, 600))
        .with_visible(false)
        .with_decorations(false)
        .with_resizable(true)
        .with_maximized(!cfg!(feature = "qa") && !startup_check)
        .build(&event_loop)?;
    let proxy = event_loop.create_proxy();
    let (tx, rx) = mpsc::sync_channel::<Message>(48);
    let rx = Arc::new(Mutex::new(rx));
    let cloud = Arc::new(cloud::Cloud::new());
    for _ in 0..4 {
        let (rx, cloud, proxy) = (rx.clone(), cloud.clone(), proxy.clone());
        thread::spawn(move || {
            loop {
                let Ok(m) = rx.lock().unwrap().recv() else {
                    break;
                };
                let reply = match cloud.call(&m.op, &m.args) {
                    Ok(data) => json!([m.id, data, null]),
                    Err(err) => json!([m.id, null, err.to_string()]),
                };
                let _ = proxy.send_event(Ui::Reply(format!("window.receive(...{reply})")));
            }
        });
    }
    let browser_proxy = event_loop.create_proxy();
    let mut browsers = std::collections::HashMap::<u64, browser::Browser>::new();
    let mut anchor: Option<browser::Browser> = None;
    let mut context = WebContext::new(Some(dir().join("view")));
    let builder = WebViewBuilder::new_with_web_context(&mut context)
        .with_background_color((14, 12, 14, 255))
        .with_additional_browser_args("--autoplay-policy=no-user-gesture-required --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling --disable-features=msWebOOUI,msPdfOOUI --disk-cache-size=67108864")
        .with_initialization_script_for_main_only(concat!("if(location.origin==='https://w.soundcloud.com'&&window!==top){(()=>{",include_str!("../ui/dsp.js"),"\n",include_str!("../ui/widget.js"),"\n})()}"),false)
        .with_https_scheme(true)
        .with_custom_protocol("snap".into(), |_, req| resource(req.uri().path()))
        .with_navigation_handler(|s| {
            s == "https://snap.localhost/index.html" || s == "snap://localhost/index.html"
        })
        .with_new_window_req_handler(|_, _| wry::NewWindowResponse::Deny)
        .with_ipc_handler(move |req| {
            if req.uri().host() != Some("snap.localhost") || req.body().len() > 1_000_000 {
                return;
            }
            if let Ok(msg) = serde_json::from_str::<Message>(req.body()) {
                if matches!(msg.op.as_str(),"browserPlayer"|"browserTransport"|"browserTask"|"browserLogin"|"browserOpen"|"browserProbe"|"browserClear"|"browserScan"|"browserBounds"|"browserClose"){
                  let _=proxy.send_event(Ui::Browser(msg));return;
                }
                if matches!(msg.op.as_str(),"open"|"login"|"logout"|"oauthReady"|"session") {return;}
                if msg.op.starts_with("win:") {
                    let _ = proxy.send_event(Ui::Command(msg.op));
                    return;
                }
                #[cfg(feature = "qa")]
                if msg.op == "report" {
                    let _ = std::fs::write(dir().join("result.json"), msg.args.to_string());
                    let _ = proxy.send_event(Ui::Command("win:exit".into()));
                    return;
                }
                let id = msg.id;
                if tx.try_send(msg).is_err() {
                    let _ = proxy.send_event(Ui::Reply(format!(
                        "window.receive({id},null,'Повторите через секунду')"
                    )));
                }
            }
        })
        .with_url("snap://localhost/index.html");
    #[cfg(feature = "qa")]
    let builder = builder
        .with_initialization_script_for_main_only(include_str!("../ui/browser.js"), true)
        .with_initialization_script_for_main_only(include_str!("../ui/site-actions.js"), true)
        .with_initialization_script_for_main_only(
            if library_check() {
                include_str!("../tests/library.js")
            } else if std::env::args_os().any(|a| a == "--check-ui") {
                include_str!("../tests/ui.js")
            } else {
                include_str!("../tests/check.js")
            },
            true,
        );
    let builder = if startup_check {
        builder.with_initialization_script(r#"if(window===top)window.addEventListener('snap-entry',()=>{
          const exit=()=>window.ipc.postMessage(JSON.stringify({id:0,op:'win:exit'}));
          if (JSON.parse(localStorage.settings || '{}').rememberSession) return exit();
          queueMicrotask(()=>{
            const entry=document.querySelector('#enter');
            if(!document.querySelector('#welcome').hidden && entry?.onclick && !entry.disabled) exit();
          });
        })"#)
    } else {
        builder
    };
    let web = builder.build(&window)?;
    browser::filter_ads(&web);
    let resize = |web: &wry::WebView, size: tao::dpi::PhysicalSize<u32>| {
        if size.width > 0 && size.height > 0 {
            let _ = web.set_bounds(browser::bounds(&json!({"w": size.width,"h":size.height})));
        }
    };
    resize(&web, window.inner_size());
    event_loop.run(move |e, _, flow| {
        *flow = ControlFlow::Wait;
        let respond = |id: u64, data: Value, error: Option<&str>| {
            let reply = json!([id, data, error]);
            let _ = web.evaluate_script(&format!("window.receive(...{reply})"));
        };
        match e {
            Event::WindowEvent {
                event: WindowEvent::Resized(size),
                ..
            } => resize(&web, size),
            Event::WindowEvent {
                event: WindowEvent::ScaleFactorChanged { new_inner_size, .. },
                ..
            } => resize(&web, *new_inner_size),
            Event::UserEvent(Ui::Browser(msg)) => {
                let id = msg.id;
                let clearing = msg.op == "browserClear";
                if msg.op == "browserTransport" {
                    if let Some(b) = msg.args["target"]
                        .as_u64()
                        .and_then(|k| browsers.get(&k))
                        .filter(|b| b.player)
                    {
                        match msg.args["command"]["method"].as_str() {
                            Some("play") => {
                                for player in browsers.values().filter(|v| v.player) {
                                    browser::mute_view(&player.web, player.id != b.id);
                                }
                            }
                            Some("pause") => browser::mute_view(&b.web, true),
                            _ => {}
                        }
                        let _ = b.web.evaluate_script(&format!(
                            "window.snapTransport?.({})",
                            msg.args["command"]
                        ));
                    }
                    respond(id, Value::Null, None);
                    return;
                }
                if msg.op == "browserBounds" {
                    if let Some(b) = browsers.values().find(|b| b.visible) {
                        let _ = b.web.set_bounds(browser::bounds(&msg.args));
                    }
                    respond(id, Value::Null, None);
                    return;
                }
                if msg.op == "browserClose" {
                    let target = msg.args["target"]
                        .as_u64()
                        .or_else(|| browsers.values().find(|b| b.visible).map(|b| b.id));
                    if let Some(b) = target.and_then(|key| browsers.remove(&key)) {
                        if b.player { browser::mute_view(&b.web,true); }
                        respond(b.id, Value::Null, None);
                        if b.visible {
                            let _ = web.focus();
                        }
                    }
                    respond(id, Value::Null, None);
                    return;
                }
                if clearing {
                    anchor.take();
                    for (_, b) in browsers.drain() {
                        respond(b.id, Value::Null, None);
                    }
                } else if browsers.len() >= 10 {
                    respond(
                        id,
                        Value::Null,
                        Some("Много запросов. Повтори через несколько секунд."),
                    );
                    return;
                }
                match browser::Browser::open(&window, browser_proxy.clone(), msg) {
                    Ok(b) => {
                        browsers.insert(id, b);
                        if clearing {
                            let p = browser_proxy.clone();
                            thread::spawn(move || {
                                thread::sleep(std::time::Duration::from_secs(2));
                                let _ = p.send_event(Ui::BrowserResult(id, json!(true)));
                            });
                        }
                    }
                    Err(e) => respond(id, Value::Null, Some(&e.to_string())),
                }
            }
            Event::UserEvent(Ui::BrowserResult(id, data)) => {
                if let Some(b) = browsers.remove(&id) {
                    if b.visible {
                        let _ = web.focus();
                        if data["handle"].is_string() {
                            // Retain the shared WebView2 profile until logout.
                            let _ = b.web.set_visible(false);
                            let _ = b.web.load_url("about:blank");
                            anchor.replace(b);
                        }
                    }
                    respond(id, data, None);
                }
            }
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => *flow = ControlFlow::Exit,
            Event::UserEvent(Ui::Reply(code)) => {
                let _ = web.evaluate_script(&code);
            }
            Event::UserEvent(Ui::Command(s)) => match s.as_str() {
                "win:mounted" if !cfg!(feature = "qa") && !startup_check => {
                    window.set_visible(true);
                    resize(&web, window.inner_size());
                    let _ = web.focus();
                }
                "win:drag" => {
                    let _ = window.drag_window();
                }
                "win:min" => window.set_minimized(true),
                "win:max" => window.set_maximized(!window.is_maximized()),
                "win:full" => window.set_fullscreen(if window.fullscreen().is_none() {
                    Some(tao::window::Fullscreen::Borderless(None))
                } else {
                    None
                }),
                "win:exit" => *flow = ControlFlow::Exit,
                _ => {}
            },
            _ => {}
        }
    })
}

#[cfg(feature = "qa")]
fn library_check() -> bool {
    std::env::args_os().any(|a| a == "--library-check")
}
