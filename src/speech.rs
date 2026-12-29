use crate::{R, bad};
use base64::{Engine, engine::general_purpose::STANDARD};
use std::{
    io::Write,
    os::windows::process::CommandExt,
    process::{Command, Stdio},
    sync::Mutex,
    time::{Duration, Instant},
};
static PROCESS: Mutex<()> = Mutex::new(());
// One bounded chunk of 16 kHz mono PCM at a time. Never use the microphone.
pub fn captions(encoded: &str) -> R<serde_json::Value> {
    let _guard = PROCESS.try_lock().map_err(|_| "Распознавание занято")?;
    let samples = STANDARD.decode(encoded)?;
    if !(32000..=640000).contains(&samples.len()) || samples.len() % 2 != 0 {
        return bad("Неверная длина записи");
    }
    let size = samples.len() as u32;
    let mut wav = Vec::with_capacity(samples.len() + 44);
    wav.extend(b"RIFF");
    wav.extend((size + 36).to_le_bytes());
    wav.extend(b"WAVEfmt ");
    for n in [16u32, 0x00010001, 16000, 32000, 0x00100002] {
        wav.extend(n.to_le_bytes())
    }
    wav.extend(b"data");
    wav.extend(size.to_le_bytes());
    wav.extend(samples);
    let home = std::env::current_exe()?.parent().unwrap().join("speech");
    #[cfg(test)]
    let home = std::env::var_os("SNAP_TEST_SPEECH")
        .map(std::path::PathBuf::from)
        .unwrap_or(home);
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|_| "Ошибка сохранения")?;
    let name: String = bytes.iter().map(|n| format!("{n:02x}")).collect();
    let tmp = crate::dir().join(name);
    std::fs::create_dir(&tmp)?;
    let process = (|| -> R<serde_json::Value> {
        let mut child = Command::new(home.join("whisper-cli.exe"))
            .creation_flags(0x08000000)
            .current_dir(&home)
            .args([
                "-m", "tiny.bin", "-l", "auto", "-ng", "-np", "-t", "3", "-ml", "58", "-sow",
                "-olrc", "-of",
            ])
            .arg(tmp.join("text"))
            .args(["-f", "-"])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?;
        let mut input = child.stdin.take().unwrap();
        let writer = std::thread::spawn(move || input.write_all(&wav));
        let start = Instant::now();
        loop {
            if let Some(status) = child.try_wait()? {
                if !status.success() {
                    return bad("Ошибка Whisper");
                }
                break;
            }
            if start.elapsed() > Duration::from_secs(60) {
                let _ = child.kill();
                let _ = child.wait();
                return bad("Распознавание заняло слишком много времени");
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        writer.join().map_err(|_| "Ошибка звука")??;
        Ok(serde_json::Value::String(std::fs::read_to_string(
            tmp.join("text.lrc"),
        )?))
    })();
    let _ = std::fs::remove_file(tmp.join("text.lrc"));
    let _ = std::fs::remove_dir(tmp);
    process
}

#[cfg(test)]
#[test]
#[ignore = "Set SNAP_TEST_SPEECH to a packaged speech folder and SNAP_TEST_SAMPLE to a 16 kHz mono PCM WAV"]
fn transcribe_sample() {
    let Some(path) = std::env::var_os("SNAP_TEST_SAMPLE") else {
        return;
    };
    let wav = std::fs::read(path).unwrap();
    let data = wav.windows(4).position(|w| w == b"data").unwrap() + 8;
    std::fs::create_dir_all(crate::dir()).unwrap();
    let lrc = captions(&STANDARD.encode(&wav[data..])).unwrap();
    assert!(
        lrc.as_str()
            .unwrap()
            .lines()
            .any(|line| line.starts_with("[00:") && line.len() > 12)
    );
}
