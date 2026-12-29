use crate::{R, auth::Session, bad, read_json};
use serde_json::{Value as V, json};
use std::sync::Mutex;
use ureq::{
    Agent,
    tls::{RootCerts, TlsConfig, TlsProvider},
};
use url::Url;

pub struct Cloud {
    http: Agent,
    session: Mutex<Session>,
}

fn sc_url(input: &str) -> R<Url> {
    let u = Url::parse(input)?;
    if u.scheme() != "https"
        || !matches!(
            u.host_str(),
            Some(
                "soundcloud.com" | "www.soundcloud.com" | "on.soundcloud.com" | "m.soundcloud.com"
            )
        )
        || !u.username().is_empty()
        || u.password().is_some()
        || u.port().is_some()
    {
        return bad("Нужна ссылка https://soundcloud.com/…");
    }
    Ok(u)
}
fn urn<'a>(input: &'a str, kind: &str) -> R<&'a str> {
    if !input.starts_with(&format!("soundcloud:{kind}:"))
        || input.split(':').count() != 3
        || !input.rsplit(':').next().is_some_and(|s| {
            !s.is_empty()
                && s.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
        })
    {
        return bad("Недопустимый URN");
    }
    Ok(input)
}
fn between<'a>(s: &'a str, from: &str, to: &str) -> &'a str {
    s.split_once(from)
        .and_then(|(_, tail)| tail.split_once(to))
        .map(|(v, _)| v)
        .unwrap_or("")
}
fn public_items(html: &str, sets: bool) -> Vec<V> {
    html.split("<h2 itemprop=\"name\"><a itemprop=\"url\" href=\"").skip(1).filter_map(|s|{
        let (path,rest)=s.split_once("\">")?;
        if !path.starts_with('/') || path.starts_with("//") || path.contains("/sets/")!=sets {return None}
        if !sets && (path.matches('/').count()!=2 || matches!(path.rsplit('/').next()?, "comments"|"followers"|"following"|"popular-tracks"|"tracks"|"reposts"|"likes"|"sets"|"albums")){return None}
        let title=html_escape::decode_html_entities(rest.split_once("</a>")?.0);
        if title.trim().eq_ignore_ascii_case("latest comments"){return None}
        let artist=html_escape::decode_html_entities(between(rest,"by <a ","</a>").split_once("\">").map(|(_,v)|v).unwrap_or(""));
        let artist=if artist.is_empty(){path.split('/').nth(1)?}else{artist.as_ref()};
        Some(json!({"id":format!("https://soundcloud.com{path}"),"title":title,"artist":artist,"seconds":0}))
    }).take(200).collect()
}
fn guest_search(html: &str) -> Vec<V> {
    html.split("<h2><a href=\"").skip(1).filter_map(|s|{
        let (path,rest)=s.split_once("\">")?;
        if !path.starts_with('/') || path.matches('/').count()!=2 || path.starts_with("//"){return None}
        let artist=path.split('/').nth(1)?;
        let title=html_escape::decode_html_entities(rest.split_once("</a>")?.0);
        Some(json!({"id":format!("https://soundcloud.com{path}"),"artist":artist,"title":title,"seconds":0}))
    }).take(24).collect()
}
// The desktop site's text-only search misreads UTF-8. The mobile page
// renders the actual track cards (including artwork) in the first response.
fn mobile_tracks(html: &str) -> Vec<V> {
    fn field<'a>(s: &'a str, attr: &str) -> std::borrow::Cow<'a, str> {
        html_escape::decode_html_entities(between(s, attr, "\""))
    }
    html.split("data-testid=\"cell-entity\"").skip(1).filter_map(|row| {
        let link = row.split_once("data-testid=\"cell-entity-link\"")?;
        let path = field(link.1,"href=\"");
        let mut parts = path.strip_prefix('/')?.split('/');
        let artist = parts.next()?;
        if artist.is_empty() || parts.next()?.is_empty() || parts.next().is_some() || path.contains(['\\','?','#']) { return None }
        let title = field(link.0,"aria-label=\"");
        if title.is_empty() {return None}
        let user = row.split_once("Information_CellSubtitle__")
            .map(|(_,x)|html_escape::decode_html_entities(between(x,"\">","<")))
            .filter(|s| !s.is_empty()).unwrap_or_else(||artist.into());
        let art = field(row, "src=\"");
        let seconds = row.split("Metadata_MetadataLabel__").skip(1).find_map(|s| {
            let label = between(s,"\">","<");
            if !label.contains(':') {return None}
            label.split(':').try_fold(0_u32, |n,part| n.checked_mul(60)?.checked_add(part.parse().ok()?))
        }).unwrap_or(0);
        Some(json!({"id":format!("https://soundcloud.com{path}"),"artist":user,"title":title,"seconds":seconds,"art":art}))
    }).take(60).collect()
}
fn public_track(id: &str, html: &str) -> R<V> {
    let meta = |p: &str| {
        html_escape::decode_html_entities(between(
            html,
            &format!("property=\"{p}\" content=\""),
            "\"",
        ))
        .into_owned()
    };
    let title = meta("og:title");
    let artist = meta("soundcloud:user");
    if title.is_empty() || artist.is_empty() {
        return bad("Не удалось открыть трек. Проверьте ссылку SoundCloud.");
    }
    let dur = between(html, "itemprop=\"duration\" content=\"PT", "\"");
    let seconds = dur.split(['H', 'M', 'S']).take(3).fold(0u64, |n, v| {
        n.saturating_mul(60).saturating_add(v.parse().unwrap_or(0))
    });
    let url = meta("og:url");
    let id = if sc_url(&url).is_ok() { &url } else { id };
    Ok(
        json!({"id":id,"artist":artist.trim_end_matches('/').rsplit('/').next(),"title":title,"art":meta("og:image"),"seconds":seconds}),
    )
}
fn track(data: &V) -> V {
    let t = data.get("track").unwrap_or(data);
    let id = t["permalink_url"].as_str().unwrap_or("");
    json!({"id":id,"urn":t["urn"],"title":t["title"],"artist":t["user"]["username"],"art":t["artwork_url"].as_str(),"seconds":t["duration"].as_u64().unwrap_or(0)/1000,"access":t["access"]})
}
fn page(data: &V) -> &[V] {
    data.get("collection")
        .unwrap_or(data)
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
}
fn tracks(data: &V) -> V {
    V::Array(
        page(data)
            .iter()
            .map(track)
            .filter(|v| v["id"] != "")
            .collect(),
    )
}
fn playlist(p: &V) -> V {
    json!({"urn":p["urn"],"title":p["title"],"art":p["artwork_url"],"url":p["permalink_url"],"count":p["track_count"],"sharing":p["sharing"]})
}
impl Cloud {
    pub fn new() -> Self {
        let http = Agent::config_builder()
            .tls_config(
                TlsConfig::builder()
                    .provider(TlsProvider::NativeTls)
                    .root_certs(RootCerts::PlatformVerifier)
                    .build(),
            )
            .timeout_global(Some(std::time::Duration::from_secs(15)))
            .user_agent("Snap/0.3 (Windows; SoundCloud desktop client)")
            .build()
            .into();
        Self {
            http,
            session: Mutex::new(Session::default()),
        }
    }
    fn text(&self, url: &str) -> R<String> {
        Ok(self
            .http
            .get(url)
            .call()?
            .body_mut()
            .with_config()
            .limit(2_000_000)
            .read_to_string()?)
    }
    fn get(&self, auth: &str, url: &str) -> R<V> {
        let u = Url::parse(url)?;
        if u.origin().ascii_serialization() != "https://api.soundcloud.com" {
            return bad("Некорректный адрес API");
        }
        read_json(
            self.http
                .get(u.as_str())
                .header("Authorization", auth)
                .header("Accept", "application/json")
                .call()?,
        )
    }
    fn collection(&self, auth: &str, path: &str) -> R<V> {
        let mut next =
            format!("https://api.soundcloud.com{path}?linked_partitioning=true&limit=200");
        if path == "/me/playlists" {
            next.push_str("&show_tracks=false")
        }
        let mut list = vec![];
        loop {
            let data = self.get(auth, &next)?;
            let chunk = page(&data);
            if path == "/me/playlists" {
                list.extend(chunk.iter().map(playlist))
            } else {
                list.extend(chunk.iter().map(track))
            }
            let Some(url) = data["next_href"].as_str() else {
                break;
            };
            if chunk.is_empty() || url == next || list.len() > 50_000 {
                return bad("Не удалось получить полный список");
            }
            next = url.into()
        }
        Ok(V::Array(list))
    }
    pub fn call(&self, op: &str, a: &V) -> R<V> {
        let arg = |k: &str| a[k].as_str().unwrap_or("");
        let signed = self.session.lock().unwrap().active();
        match op {
            "session" => return Ok(json!(signed)),
            "oauthReady" => return Ok(json!(Session::configured())),
            "login" => {
                let s = Session::login(&self.http, a)?;
                *self.session.lock().unwrap() = s;
                return Ok(json!(true));
            }
            "logout" => return self.session.lock().unwrap().logout(&self.http),
            "open" => {
                open::that_detached(sc_url(arg("url"))?.as_str())?;
                return Ok(V::Null);
            }
            "captions" => return crate::speech::captions(arg("pcm")),
            "playCount" => {
                let url = sc_url(arg("url"))?;
                let html = self.text(url.as_str())?;
                return Ok(json!(
                    between(&html, "property=\"soundcloud:play_count\" content=\"", "\"")
                        .parse::<u64>()
                        .ok()
                ));
            }
            "lyrics" => {
                let mut url = Url::parse("https://lrclib.net/api/search")?;
                let title = arg("title").trim();
                let artist = arg("artist").trim();
                if title.is_empty() || artist.is_empty() {
                    return Ok(V::Null);
                }
                if a["broad"] == true {
                    url.query_pairs_mut().append_pair("q", title);
                } else {
                    url.query_pairs_mut()
                        .append_pair("track_name", title)
                        .append_pair("artist_name", artist);
                }
                let data = read_json(self.http.get(url.as_str()).call()?)?;
                let norm = |s: &str| {
                    s.to_lowercase()
                        .chars()
                        .filter(|c| c.is_alphanumeric())
                        .collect::<String>()
                };
                let user = norm(artist);
                let name = norm(title);
                let length = a["seconds"].as_f64().unwrap_or_default();
                let mut best = None;
                let mut cost = f64::INFINITY;
                for row in page(&data) {
                    let performer = norm(row["artistName"].as_str().unwrap_or(""));
                    let track = norm(row["trackName"].as_str().unwrap_or(""));
                    let seconds = row["duration"].as_f64().unwrap_or_default();
                    let delta = if length > 0. && seconds > 0. {
                        (seconds - length).abs()
                    } else {
                        0.
                    };
                    let same =
                        performer == user || (user.len() > 4 && performer.starts_with(&user));
                    if track != name || !same || delta > 35. {
                        continue;
                    }
                    let synced = row["syncedLyrics"]
                        .as_str()
                        .is_some_and(|s| !s.trim().is_empty());
                    if !synced
                        && row["plainLyrics"].as_str().unwrap_or("").trim().is_empty()
                        && row["instrumental"] != true
                    {
                        continue;
                    }
                    let score = delta + if synced { 0. } else { 5. };
                    if score < cost {
                        cost = score;
                        best = Some(row)
                    }
                }
                return Ok(best.map(|row|json!({"plain":row["plainLyrics"],"synced":row["syncedLyrics"],"instrumental":row["instrumental"]})).unwrap_or(V::Null));
            }
            "publicProfile" => {
                let handle = arg("handle")
                    .trim()
                    .trim_end_matches('/')
                    .trim_start_matches("https://soundcloud.com/")
                    .trim_start_matches('@');
                if handle.is_empty()
                    || handle.len() > 100
                    || !handle
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
                {
                    return bad("Введи адрес профиля или @имя SoundCloud");
                }
                let url = format!("https://soundcloud.com/{handle}");
                let html = self.text(&url)?;
                let property = |s: &str| {
                    html_escape::decode_html_entities(between(
                        &html,
                        &format!("property=\"og:{s}\" content=\""),
                        "\"",
                    ))
                    .into_owned()
                };
                if property("type") != "music.musician" {
                    return bad("Профиль SoundCloud не найден");
                }
                return Ok(
                    json!({"id":format!("public:{handle}"),"name":property("title"),"handle":handle,"avatar":property("image"),"url":url,"preview":true}),
                );
            }
            "publicItems" => {
                let url = sc_url(arg("url"))?;
                return Ok(json!(public_items(
                    &self.text(url.as_str())?,
                    a["sets"] == true
                )));
            }
            "meta" => {
                let url = sc_url(arg("url"))?;
                return public_track(url.as_str(), &self.text(url.as_str())?);
            }
            "search" if !signed => {
                let q = arg("q");
                if q.starts_with("https://") {
                    let url = sc_url(q)?;
                    let html = self.text(url.as_str())?;
                    if url.path().contains("/sets/") {
                        return Ok(json!(public_items(&html, false)));
                    }
                    return Ok(json!([public_track(q, &html)?]));
                }
                let mut url = Url::parse("https://m.soundcloud.com/search/sounds")?;
                url.query_pairs_mut().append_pair("q", q);
                let mobile = url.as_str().replace('+', "%20");
                if let Ok(html) = self.text(&mobile) {
                    let rows = mobile_tracks(&html);
                    if !rows.is_empty() {
                        return Ok(V::Array(rows));
                    }
                }
                return Ok(json!(guest_search(&self.text(&mobile.replacen(
                    "m.soundcloud.com",
                    "soundcloud.com",
                    1
                ))?)));
            }
            _ => {}
        }
        let auth = self.session.lock().unwrap().header(&self.http)?;
        let get = |path: &str| self.get(&auth, &format!("https://api.soundcloud.com{path}"));
        let id = arg("urn");
        match op {
            "me" => {
                let d = get("/me")?;
                Ok(
                    json!({"id":d["urn"],"name":d["username"],"handle":d["permalink"],"avatar":d["avatar_url"],"url":d["permalink_url"]}),
                )
            }
            "likes" => self.collection(&auth, "/me/likes/tracks"),
            "sets" => self.collection(&auth, "/me/playlists"),
            "set" => self.collection(
                &auth,
                &format!("/playlists/{}/tracks", urn(id, "playlists")?),
            ),
            "search" => {
                let q = arg("q");
                if q.starts_with("https://") {
                    let mut url = Url::parse("https://api.soundcloud.com/resolve")?;
                    url.query_pairs_mut()
                        .append_pair("url", sc_url(q)?.as_str());
                    let d = self.get(&auth, url.as_str())?;
                    if d["kind"] == "playlist" {
                        return self.collection(
                            &auth,
                            &format!(
                                "/playlists/{}/tracks",
                                urn(d["urn"].as_str().unwrap_or(""), "playlists")?
                            ),
                        );
                    }
                    if d["kind"] != "track" {
                        return bad("Вставьте ссылку на трек или плейлист");
                    }
                    return Ok(json!([track(&d)]));
                }
                let mut url = Url::parse("https://api.soundcloud.com/tracks")?;
                url.query_pairs_mut()
                    .append_pair("q", q)
                    .append_pair("limit", "60");
                Ok(tracks(&self.get(&auth, url.as_str())?))
            }
            "related" => Ok(tracks(&get(&format!(
                "/tracks/{}/related",
                urn(id, "tracks")?
            ))?)),
            "stream" => {
                let d = get(&format!("/tracks/{}/streams", urn(id, "tracks")?))?;
                for key in ["hls_aac_160_url", "hls_aac_96_url", "http_mp3_128_url"] {
                    if let Some(url) = d[key].as_str() {
                        if url.starts_with("https://") {
                            return Ok(json!({"url":url,"hls":key.starts_with("hls")}));
                        }
                    }
                }
                bad("Нет полного потока. Открываю виджет SoundCloud")
            }
            "like" => {
                let url = format!(
                    "https://api.soundcloud.com/likes/tracks/{}",
                    urn(id, "tracks")?
                );
                if a["value"] == true {
                    self.http
                        .post(&url)
                        .header("Authorization", auth)
                        .send_empty()?;
                } else {
                    self.http
                        .delete(&url)
                        .header("Authorization", auth)
                        .call()?;
                }
                Ok(V::Null)
            }
            "saveSet" => {
                let items = a["tracks"]
                    .as_array()
                    .ok_or("Нужны треки")?
                    .iter()
                    .map(|t| urn(t.as_str().unwrap_or(""), "tracks").map(|u| json!({"urn":u})))
                    .collect::<R<Vec<_>>>()?;
                let mut body = json!({"playlist":{"title":arg("title"),"tracks":items}});
                let response = if id.is_empty() {
                    body["playlist"]["sharing"] = json!("private");
                    self.http
                        .post("https://api.soundcloud.com/playlists")
                        .header("Authorization", auth)
                        .send_json(body)?
                } else {
                    self.http
                        .put(format!(
                            "https://api.soundcloud.com/playlists/{}",
                            urn(id, "playlists")?
                        ))
                        .header("Authorization", auth)
                        .send_json(body)?
                };
                if response.status() == 204 {
                    return Ok(V::Null);
                }
                Ok(playlist(&read_json(response)?))
            }
            _ => bad("Неизвестный запрос"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn safe_urls() {
        assert!(sc_url("https://soundcloud.com.evil.example/a").is_err());
        assert!(sc_url("https://soundcloud.com@localhost/a").is_err());
        assert!(urn("soundcloud:tracks:1/../me", "tracks").is_err());
        assert!(urn("soundcloud:tracks:123", "tracks").is_ok())
    }
    #[test]
    fn parse_search() {
        let list = guest_search("<h2><a href=\"/test/song\">A &amp; B</a>");
        assert_eq!(list[0]["title"], "A & B")
    }
    #[test]
    fn mobile_results() {
        let list = mobile_tracks(
            r#"<div data-testid="cell-entity"><a aria-label="Я &amp; Ты" data-testid="cell-entity-link" href="/art/song"><img src="https://i1.sndcdn.com/x.jpg"><div class="Information_CellSubtitle__a">Дуэт</div><div class="Metadata_MetadataLabel__b">3:17</div></a></div>"#,
        );
        assert_eq!(list[0]["title"], "Я & Ты");
        assert_eq!(list[0]["artist"], "Дуэт");
        assert_eq!(list[0]["seconds"], 197);
    }
    #[test]
    #[ignore]
    fn search_titles() {
        let cloud = Cloud::new();
        for title in [
            "Меня зовут Василий",
            "Smells Like Teen Spirit",
            "unki ВАЗ 2107",
        ] {
            let found = cloud.call("search", &json!({"q":title})).unwrap();
            let key = |s: &str| {
                s.to_lowercase()
                    .chars()
                    .filter(|c| c.is_alphanumeric())
                    .collect::<String>()
            };
            assert!(
                page(&found)
                    .iter()
                    .any(|t| key(t["title"].as_str().unwrap()).contains(&key(title))
                        && t["art"].as_str().is_some_and(|s| s.starts_with("https://"))),
                "{title}: {found}"
            );
        }
    }
    #[test]
    fn list_formats() {
        let t = json!({"permalink_url":"x","title":"A","duration":23000});
        assert_eq!(
            tracks(&json!({"collection":[{"track":t}]})),
            tracks(&json!([t]))
        );
    }
    #[test]
    #[ignore]
    fn online() {
        let cloud = Cloud::new();
        let rows = cloud
            .call("search", &json!({"q":"odesza a moment apart"}))
            .unwrap();
        assert!(!page(&rows).is_empty());
        let meta = cloud.call("meta", &json!({"url":rows[0]["id"]})).unwrap();
        assert!(meta["seconds"].as_u64().unwrap() > 0);
        let profile = cloud
            .call("publicProfile", &json!({"handle":"odesza"}))
            .unwrap();
        assert_eq!(profile["name"], "ODESZA");
        let likes = cloud
            .call(
                "publicItems",
                &json!({"url":"https://soundcloud.com/odesza/likes"}),
            )
            .unwrap();
        assert!(!page(&likes).is_empty());
    }
}
