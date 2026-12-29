use crate::{Message, R, Ui, bad, dir};
use serde::Deserialize;
use serde_json::{Value, json};
use tao::{event_loop::EventLoopProxy, window::Window};
use url::Url;
use wry::{
    Rect, WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows,
    dpi::{PhysicalPosition, PhysicalSize},
};

// This child is isolated from Snap's application bridge. It is never given
// the parent origin, access to the profile database or any privileged commands.
pub struct Browser {
    pub id: u64,
    pub visible: bool,
    pub player: bool,
    pub web: WebView,
    _profile: WebContext,
}
#[derive(Deserialize, Default)]
#[serde(default)]
struct Card {
    path: String,
    title: String,
    artist: String,
    art: String,
    section: String,
    kind: String,
    seconds: u32,
    plays: String,
    album: String,
}
#[derive(Deserialize)]
struct Report {
    handle: String,
    #[serde(default)]
    tracks: Vec<Card>,
    #[serde(default)]
    name: String,
    #[serde(default)]
    avatar: String,
    #[serde(default)]
    complete: bool,
    #[serde(default)]
    empty: bool,
    #[serde(default)]
    followers: String,
}
fn cover(s: &str) -> &str {
    if s.len() < 1024
        && Url::parse(s).is_ok_and(|u| {
            u.scheme() == "https" && u.host_str().is_some_and(|h| h.ends_with(".sndcdn.com"))
        })
    {
        s
    } else {
        ""
    }
}
fn profile_message(text: &str) -> Option<Value> {
    if text.len() > 4_000_000 {
        return None;
    }
    let Report {
        handle,
        tracks,
        name,
        avatar,
        complete,
        empty,
        followers,
    } = serde_json::from_str(text).ok()?;
    if handle.is_empty()
        || handle.len() > 100
        || !handle
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
        || [
            "you",
            "discover",
            "stream",
            "upload",
            "search",
            "settings",
            "messages",
            "notifications",
            "signin",
            "logout",
            "feed",
        ]
        .contains(&handle.as_str())
    {
        return None;
    }
    let tracks:Vec<_>=tracks.into_iter().take(5000).filter_map(|row|{
        let path=row.path;
        if path.len()>550 || !path.starts_with('/') || path.starts_with("//") || path.contains(['\\','?','#']) || path.starts_with("/you/") || path.contains("..") || path.chars().any(|c|c.is_control()) {return None}
        let kind=match row.kind.as_str(){
            "set"|"album"|"mix"|"artist"|"station"|"page"=>row.kind.as_str(),
            _ if path.matches('/').count()==2=>"track",
            _=>return None,
        };
        if row.title.is_empty() || row.title.len()>800 || row.section.len()>450 || row.artist.len()>800{return None}
        let artist=if row.artist.is_empty(){path.split('/').nth(1)?}else{&row.artist};
        Some(json!({"id":format!("https://soundcloud.com{path}"),"title":row.title,"artist":artist,"art":cover(&row.art),"plays":row.plays,"album":row.album,"seconds":row.seconds,"section":row.section,"kind":kind}))
    }).collect();
    Some(
        json!({"handle":handle,"tracks":tracks,"name":name.chars().take(120).collect::<String>(),"avatar":cover(&avatar),"complete":complete,"empty":empty,"followers":followers}),
    )
}
pub fn bounds(a: &Value) -> Rect {
    let n = |key: &str, fallback: i64| a[key].as_i64().unwrap_or(fallback).clamp(0, 20000);
    Rect {
        position: PhysicalPosition::new(n("x", 0) as i32, n("y", 0) as i32).into(),
        size: PhysicalSize::new(n("w", 1250).max(1) as u32, n("h", 850).max(1) as u32).into(),
    }
}
fn origin(s: &str) -> bool {
    Url::parse(s).is_ok_and(|u| {
        u.scheme() == "https"
            && u.port().is_none()
            && u.username().is_empty()
            && u.password().is_none()
            && matches!(
                u.host_str(),
                Some(
                    "soundcloud.com"
                        | "www.soundcloud.com"
                        | "secure.soundcloud.com"
                        | "auth.soundcloud.com"
                )
            )
    })
}
impl Browser {
    pub fn open(parent: &Window, proxy: EventLoopProxy<Ui>, m: Message) -> R<Self> {
        let id = m.id;
        let blank = m.op == "browserClear";
        let login = m.op == "browserLogin";
        let task = m.op == "browserTask";
        let player = m.op == "browserPlayer";
        let scan = m.op == "browserScan";
        let visible = login || m.op == "browserOpen";
        let page = match m.op.as_str() {
            "browserLogin" | "browserProbe" => "https://soundcloud.com/you/likes",
            "browserClear" => "about:blank",
            "browserPlayer" | "browserTask" | "browserOpen" | "browserScan" => {
                let url = m.args["url"].as_str().ok_or("Нет ссылки")?;
                if !url.starts_with("https://soundcloud.com/") || !origin(url) {
                    return bad("Нужна страница SoundCloud");
                }
                url
            }
            _ => return bad("Неизвестный режим"),
        };
        let root = dir();
        #[cfg(feature = "qa")]
        let root = if crate::library_check() {
            if !matches!(m.op.as_str(), "browserProbe" | "browserScan")
                && !(task
                    && (m.args["type"] == "readLike"
                        || (m.args["type"] == "suggest"
                            && m.args["query"] == "feofilov"
                            && page == "https://soundcloud.com/search/people?q=feofilov")))
            {
                return bad("Read only");
            }
            std::path::PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap())
                .join("SnapSoundcloud")
        } else {
            root
        };
        let mut profile = WebContext::new(Some(root.join("soundcloud-session")));
        let mut builder = WebViewBuilder::new_with_web_context(&mut profile)
            .with_incognito(false)
            .with_additional_browser_args("--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows")
            .with_visible(true)
            .with_focused(visible)
            .with_bounds(if !visible {bounds(&json!({"x":18000,"y":18000}))}else{bounds(&m.args)})
            .with_background_color((24, 21, 24, 255))
            .with_navigation_handler(|s| s == "about:blank" || origin(&s))
            .with_new_window_req_handler(move |s, _| {
                let provider = Url::parse(&s).is_ok_and(|url| {
                    url.scheme() == "https"
                        && matches!(
                            url.host_str(),
                            Some(
                                "accounts.google.com"
                                    | "appleid.apple.com"
                                    | "www.facebook.com"
                                    | "facebook.com"
                                    | "auth.soundcloud.com"
                                    | "secure.soundcloud.com"
                                    | "soundcloud.com"
                            )
                        )
                });
                if login && (provider || s == "about:blank") {
                    wry::NewWindowResponse::Allow
                } else {
                    wry::NewWindowResponse::Deny
                }
            })
            .with_url(page);
        if task && m.args["type"] == "download" {
            let folder = dir().join("transfers");
            std::fs::create_dir_all(&folder)?;
            let mut random = [0u8; 16];
            getrandom::fill(&mut random).map_err(|_| "Ошибка сохранения")?;
            let key: String = random.iter().map(|b| format!("{b:02x}")).collect();
            let dest = folder.join(&key);
            let target = dest.clone();
            let sender = proxy.clone();
            let mut started = false;
            builder = builder
                .with_download_started_handler(move |uri, path| {
                    let allowed = Url::parse(&uri).is_ok_and(|u| {
                        u.scheme() == "https"
                            && u.host_str().is_some_and(|h| {
                                h.ends_with(".sndcdn.com")
                                    || h.ends_with(".soundcloud.com")
                                    || h.ends_with(".soundcloud.cloud")
                                    || h == "soundcloud.com"
                            })
                    });
                    let audio = path.extension().is_some_and(|ext| {
                        matches!(
                            ext.to_string_lossy().to_ascii_lowercase().as_str(),
                            "wav"
                                | "mp3"
                                | "aac"
                                | "m4a"
                                | "ogg"
                                | "flac"
                                | "opus"
                                | "webm"
                                | "aif"
                                | "aiff"
                        )
                    });
                    if started || !allowed || !audio {
                        return false;
                    }
                    started = true;
                    *path = target.clone();
                    true
                })
                .with_download_completed_handler(move |_, _, ok| {
                    let result = if ok && dest.is_file() {
                        json!({"done":true,"file":key})
                    } else {
                        let _ = std::fs::remove_file(&dest);
                        json!({"failed":true})
                    };
                    let _ = sender.send_event(Ui::BrowserResult(id, result));
                });
        } else {
            builder = builder.with_download_started_handler(|_, _| false);
        }
        if !blank {
            let mode = json!(m.op);
            let work = if player {
                let guest = cfg!(feature = "qa") && m.args["handle"] == "qa-public";
                format!(
                    "if(window===top&&location.origin==='https://soundcloud.com'){{const job={},guestQA={guest};\n{}\n{}\n{}\n{}\n}}",
                    m.args,
                    include_str!("../ui/dsp.js"),
                    include_str!("../ui/widget.js"),
                    include_str!("../ui/site-actions.js"),
                    include_str!("../ui/site-player.js")
                )
            } else if task {
                let args = serde_json::to_string(&m.args)?;
                format!(
                    "if(window===top&&location.origin==='https://soundcloud.com'){{ {} ; const job=JSON.parse({}); if(job.type==='messages'&&location.pathname.startsWith('/messages/')||location.pathname.replace(/%3A/ig,\x27:\x27).replace(/\\/$/,\x27\x27)===new URL(job.url).pathname.replace(/\\/$/,\x27\x27))siteAction(job).then(res=>{{if(mode==='browserTask')window.ipc.postMessage(JSON.stringify(res))}}).catch(e=>{{if(mode==='browserTask')window.ipc.postMessage(JSON.stringify({{error:e.message.slice(0,200)}}))}}); }}",
                    include_str!("../ui/site-actions.js"),
                    json!(args)
                )
            } else {
                String::new()
            };
            let init = format!(
                "(()=>{{const mode={mode};const expected={};\n{}\n}})()",
                m.args["expected"],
                include_str!("../ui/browser.js").to_owned()
                    + &work
                    + if cfg!(feature = "qa") {
                        ";window.testCards=musicCards;window.testMode=mode;"
                    } else {
                        ""
                    }
            );
            builder = builder.with_initialization_script_for_main_only(&init, true);
            if m.op != "browserOpen" {
                #[cfg(feature = "qa")]
                if !crate::library_check() {
                    builder = builder.with_initialization_script_for_main_only(
                        include_str!("../tests/site.js"),
                        true,
                    );
                }
                builder = builder.with_ipc_handler(move |req| {
                    if req.uri().scheme_str() != Some("https")
                        || req.uri().host() != Some("soundcloud.com")
                    {
                        return;
                    }
                    if player {
                        if req.body().len() < 900000 {
                            if let Ok(data) = serde_json::from_str::<Value>(req.body()) {
                                if matches!(
                                    data["method"].as_str(),
                                    Some(
                                        "ready"
                                            | "pause"
                                            | "finish"
                                            | "error"
                                            | "playProgress"
                                            | "getDuration"
                                            | "snapAudio"
                                            | "captionChunk"
                                            | "liked"
                                    )
                                ) {
                                    let _ = proxy.send_event(Ui::Reply(format!(
                                        "window.snapPlayerEvent?.({id},{data})"
                                    )));
                                }
                            }
                        }
                        return;
                    }
                    #[cfg(feature = "qa")]
                    if req.body().starts_with("qa:") {
                        let _ = proxy.send_event(Ui::BrowserResult(id, json!(req.body())));
                        return;
                    }
                    if task {
                        if req.body().len() > 1_800_000 {
                            return;
                        }
                        let data = serde_json::from_str::<Value>(req.body())
                            .ok()
                            .filter(|v| {
                                v.is_object()
                                    && (v["done"] == true
                                        || v["items"].is_array()
                                        || v["error"].is_string())
                            })
                            .unwrap_or(json!({"failed":true}));
                        let _ = proxy.send_event(Ui::BrowserResult(id, data));
                        return;
                    }
                    if scan {
                        if let Some(report) = req.body().strip_prefix("preview:") {
                            if let Some(data) = profile_message(report) {
                                let _ = proxy.send_event(Ui::Reply(format!(
                                    "window.snapPreview?.({id},{data})"
                                )));
                            }
                            return;
                        }
                    }
                    let data = match req.body().as_str() {
                        "signed-out" => Some(json!({"signedOut":true})),
                        "failed" => Some(json!({"failed":true})),
                        _ => profile_message(req.body()),
                    };
                    if let Some(data) = data {
                        let _ = proxy.send_event(Ui::BrowserResult(id, data));
                    }
                });
            }
        }
        let web = builder.build_as_child(parent)?;
        if !visible { mute_view(&web,true); }
        if !login && !blank {
            filter_ads(&web);
        }
        if blank {
            web.clear_all_browsing_data()?
        }
        Ok(Self {
            id,
            visible,
            player,
            web,
            _profile: profile,
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn browser_profile_only() {
        assert!(profile_message(r#"{"handle":"you"}"#).is_none());
        assert!(profile_message(r#"{"handle":"not/a/profile"}"#).is_none());
        let data=profile_message(r#"{"handle":"test-01","tracks":[{"path":"/artist/song","title":"Песня","other":"ignore"},{"path":"//example.com","title":"no"}]}"#).unwrap();
        assert_eq!(data["tracks"].as_array().unwrap().len(), 1);
        assert!(data["tracks"][0].get("other").is_none());
    }
}

// Only filter dedicated advertising hosts. Never examine credentials,
// audio, analytics for real plays, or login requests.
const AD_HOSTS: &[&str] = &[
    "doubleclick.net",
    "googlesyndication.com",
    "googleadservices.com",
    "adnxs.com",
    "ads.soundcloud.com",
    "ads-api.soundcloud.com",
    "adswizz.com",
    "adservice.google.com",
    "adform.net",
    "adsrvr.org",
    "smartadserver.com",
    "amazon-adsystem.com",
    "moatads.com",
    "imasdk.googleapis.com",
];
fn ad_host(host: &str) -> bool {
    AD_HOSTS
        .iter()
        .any(|d| host == *d || host.strip_suffix(d).is_some_and(|p| p.ends_with('.')))
}
pub fn mute_view(view: &WebView, muted: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_8;
    use windows_core::Interface;
    use wry::WebViewExtWindows;
    if let Ok(audio) = view.webview().cast::<ICoreWebView2_8>() {
        unsafe { let _ = audio.SetIsMuted(muted); }
    }
}

pub fn filter_ads(view: &WebView) {
    use webview2_com::{
        Microsoft::Web::WebView2::Win32::COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
        WebResourceRequestedEventHandler, take_pwstr,
    };
    use windows_core::HSTRING;
    use wry::WebViewExtWindows;
    let web = view.webview();
    let env = view.environment();
    // All callbacks execute on the WebView2 UI thread. Filters are scoped
    // to this view and the handler is released when the view is destroyed.
    unsafe {
        let handler = WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut uri = windows_core::PWSTR::null();
            args.Request()?.Uri(&mut uri)?;
            if Url::parse(&take_pwstr(uri)).is_ok_and(|u| u.host_str().is_some_and(ad_host)) {
                let response = env.CreateWebResourceResponse(
                    None,
                    204,
                    &HSTRING::from("No Content"),
                    &HSTRING::from("Cache-Control: no-store"),
                )?;
                args.SetResponse(&response)?;
            }
            Ok(())
        }));
        let mut token = 0;
        if web.add_WebResourceRequested(&handler, &mut token).is_err() {
            return;
        }
        for domain in AD_HOSTS {
            for prefix in ["https://", "https://*."] {
                let _ = web.AddWebResourceRequestedFilter(
                    &HSTRING::from(format!("{prefix}{domain}/*")),
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                );
            }
        }
    }
}
#[test]
fn ads_are_host_scoped() {
    assert!(ad_host("pubads.g.doubleclick.net"));
    for host in [
        "soundcloud.com",
        "api-v2.soundcloud.com",
        "secure.soundcloud.com",
        "i1.sndcdn.com",
        "notdoubleclick.net",
        "doubleclick.net.example.com",
    ] {
        assert!(!ad_host(host))
    }
}
