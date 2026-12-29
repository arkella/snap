use crate::{R, bad, read_json};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    net::TcpListener,
    path::PathBuf,
    ptr,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use url::Url;
use windows_sys::Win32::{Foundation::LocalFree, Security::Cryptography::*};

const REDIRECT: &str = "http://127.0.0.1:43877/callback";

#[derive(Serialize, Deserialize, Default)]
pub struct Session {
    client: String,
    secret: String,
    token: String,
    refresh: String,
    until: u64,
}

fn seal(data: &[u8], encrypt: bool) -> R<Vec<u8>> {
    let src = CRYPT_INTEGER_BLOB {
        cbData: data.len().try_into()?,
        pbData: data.as_ptr() as *mut u8,
    };
    let mut dst = CRYPT_INTEGER_BLOB::default();
    // DPAPI reads src during this call. Its result belongs to LocalAlloc.
    unsafe {
        let ok = if encrypt {
            CryptProtectData(
                &src,
                ptr::null(),
                ptr::null(),
                ptr::null_mut(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut dst,
            )
        } else {
            CryptUnprotectData(
                &src,
                ptr::null_mut(),
                ptr::null(),
                ptr::null_mut(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut dst,
            )
        };
        if ok == 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        let result = std::slice::from_raw_parts(dst.pbData, dst.cbData as usize).to_vec();
        LocalFree(dst.pbData.cast());
        Ok(result)
    }
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
fn random() -> R<String> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(|_| "Нет системного генератора")?;
    Ok(B64.encode(bytes))
}

fn callback(request: &str, state: &str) -> Option<String> {
    let mut words = request.lines().next()?.split_whitespace();
    if words.next()? != "GET" {
        return None;
    }
    let u = Url::parse(&format!("http://127.0.0.1{}", words.next()?)).ok()?;
    if u.path() != "/callback" || !u.query_pairs().any(|(k, v)| k == "state" && v == state) {
        return None;
    }
    u.query_pairs()
        .find(|(k, _)| k == "code")
        .map(|(_, v)| v.into_owned())
}

fn authorize(client: &str, verifier: &str) -> R<String> {
    let state = random()?;
    let socket = TcpListener::bind("127.0.0.1:43877").map_err(|_| "Порт входа 43877 занят")?;
    socket.set_nonblocking(true)?;
    let mut url = Url::parse("https://secure.soundcloud.com/authorize")?;
    url.query_pairs_mut().extend_pairs([
        ("client_id", client),
        ("redirect_uri", REDIRECT),
        ("response_type", "code"),
        (
            "code_challenge",
            &B64.encode(Sha256::digest(verifier.as_bytes())),
        ),
        ("code_challenge_method", "S256"),
        ("state", &state),
    ]);
    open::that_detached(url.as_str())?;
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(180) {
        if let Ok((mut stream, _)) = socket.accept() {
            stream.set_read_timeout(Some(Duration::from_secs(2)))?;
            let mut buf = [0; 8192];
            let n = stream.read(&mut buf).unwrap_or_default();
            if let Some(code) = callback(&String::from_utf8_lossy(&buf[..n]), &state) {
                let _=stream.write_all("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n<!doctype html><html lang='ru'><title>Snap · SoundCloud</title><body style='background:#100d10;color:#fff;text-align:center;padding:18vh 12px;font:18px system-ui'><h1>snap<span style='color:#ff2c62'>.</span></h1>Ответ SoundCloud получен. Вернись в Snap для проверки входа.<p>Эту вкладку можно закрыть.</p>".as_bytes());
                return Ok(code);
            }
            let _ = stream.write_all(
                b"HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\nInvalid callback.",
            );
        }
        std::thread::sleep(Duration::from_millis(100))
    }
    bad("Время входа истекло")
}

impl Session {
    fn path() -> PathBuf {
        crate::dir().join("session.bin")
    }
    pub fn configured() -> bool {
        ["SNAP_CLIENT_ID", "SNAP_CLIENT_SECRET"]
            .iter()
            .all(|k| std::env::var(k).is_ok_and(|v| !v.trim().is_empty()))
            || Self::app_keys().is_some()
    }
    fn app_keys() -> Option<(String, String)> {
        let protected = fs::read(crate::dir().join("oauth-app.bin")).ok()?;
        serde_json::from_slice(&seal(&protected, false).ok()?).ok()
    }
    pub fn active(&self) -> bool {
        !self.token.is_empty()
    }
    pub fn login(agent: &ureq::Agent, params: &Value) -> R<Self> {
        let mut session = Self::default();
        let saved = Self::app_keys().unwrap_or_default();
        for (k, key, out) in [
            ("client", "SNAP_CLIENT_ID", &mut session.client),
            ("secret", "SNAP_CLIENT_SECRET", &mut session.secret),
        ] {
            *out = std::env::var(key)
                .unwrap_or_else(|_| params[k].as_str().unwrap_or("").trim().to_owned());
            if out.is_empty()
                && params["client"].as_str().unwrap_or("").trim().is_empty()
                && params["secret"].as_str().unwrap_or("").trim().is_empty()
            {
                *out = if k == "client" {
                    saved.0.clone()
                } else {
                    saved.1.clone()
                };
            }
            if out.is_empty() {
                return bad("Укажите Client ID и Client Secret приложения SoundCloud");
            }
        }
        let verifier = random()?;
        let code = authorize(&session.client, &verifier)?;
        session.exchange(
            agent,
            &[
                ("grant_type", "authorization_code"),
                ("redirect_uri", REDIRECT),
                ("code_verifier", &verifier),
                ("code", &code),
            ],
        )?;
        if params["remember"] == true {
            fs::write(
                crate::dir().join("oauth-app.bin"),
                seal(
                    &serde_json::to_vec(&(&session.client, &session.secret))?,
                    true,
                )?,
            )?;
        }
        Ok(session)
    }
    fn exchange(&mut self, agent: &ureq::Agent, extra: &[(&str, &str)]) -> R<()> {
        let mut form = vec![
            ("client_id", self.client.as_str()),
            ("client_secret", self.secret.as_str()),
        ];
        form.extend_from_slice(extra);
        let data = read_json(
            agent
                .post("https://secure.soundcloud.com/oauth/token")
                .send_form(form)?,
        )?;
        self.token = data["access_token"]
            .as_str()
            .ok_or("SoundCloud отклонил вход")?
            .into();
        self.refresh = data["refresh_token"]
            .as_str()
            .ok_or("Не получен refresh token")?
            .into();
        self.until = now() + data["expires_in"].as_u64().unwrap_or(3600);
        let tmp = Self::path().with_extension("tmp");
        fs::write(&tmp, seal(&serde_json::to_vec(self)?, true)?)?;
        fs::rename(tmp, Self::path())?;
        Ok(())
    }
    pub fn header(&mut self, agent: &ureq::Agent) -> R<String> {
        if !self.active() {
            return bad("Войдите через SoundCloud");
        }
        if now() + 90 >= self.until {
            let refresh = self.refresh.clone();
            self.exchange(
                agent,
                &[("grant_type", "refresh_token"), ("refresh_token", &refresh)],
            )?;
        }
        Ok(format!("OAuth {}", self.token))
    }
    pub fn logout(&mut self, agent: &ureq::Agent) -> R<Value> {
        let revoked = self.header(agent).ok().is_some_and(|h| {
            agent
                .post("https://api.soundcloud.com/disconnect")
                .header("Authorization", h)
                .send_empty()
                .is_ok()
        });
        if Self::path().exists() {
            fs::remove_file(Self::path())?
        }
        *self = Self::default();
        Ok(Value::Bool(revoked))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn state_is_bound() {
        let req = "GET /callback?code=ok&state=test HTTP/1.1";
        assert_eq!(callback(req, "test").as_deref(), Some("ok"));
        assert!(callback(req, "other").is_none());
    }
    #[test]
    fn local_secret() {
        let cipher = seal(b"test", true).unwrap();
        assert_ne!(cipher, b"test");
        assert_eq!(seal(&cipher, false).unwrap(), b"test");
    }
}
