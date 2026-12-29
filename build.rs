use std::{env, fs, path::PathBuf};

fn u16s(bytes: &mut Vec<u8>, values: &[u16]) {
    for x in values {
        bytes.extend(x.to_le_bytes())
    }
}
fn u32s(bytes: &mut Vec<u8>, values: &[u32]) {
    for x in values {
        bytes.extend(x.to_le_bytes())
    }
}
// Windows RES record with ordinal type/name. The group references PNG icon frames.
fn record(bytes: &mut Vec<u8>, kind: u16, id: u16, data: &[u8]) {
    u32s(bytes, &[data.len() as u32, 32]);
    u16s(bytes, &[0xffff, kind, 0xffff, id]);
    u32s(bytes, &[0, if kind == 0 { 0 } else { 0x1030 }, 0, 0]);
    bytes.extend(data);
    while bytes.len() % 4 != 0 {
        bytes.push(0)
    }
}
// VERSIONINFO for Task Manager. Use the same RES writer for GNU and MSVC.
fn version_block(key: &str, text: bool, value: &[u8], children: &[Vec<u8>]) -> Vec<u8> {
    let mut block = Vec::new();
    let len = if text { value.len() / 2 } else { value.len() };
    u16s(&mut block, &[0, len as u16, text as u16]);
    for w in key.encode_utf16().chain([0]) {
        u16s(&mut block, &[w]);
    }
    for part in std::iter::once(value).chain(children.iter().map(Vec::as_slice)) {
        while block.len() % 4 != 0 {
            block.push(0)
        }
        block.extend_from_slice(part);
    }
    let size = block.len() as u16;
    block[..2].copy_from_slice(&size.to_le_bytes());
    block
}
fn version_info() -> Vec<u8> {
    let version = env!("CARGO_PKG_VERSION");
    let values = [
        ("FileDescription", "snap."),
        ("ProductName", "snap."),
        ("InternalName", "snap."),
        ("OriginalFilename", "snap..exe"),
        ("FileVersion", version),
        ("ProductVersion", version),
    ];
    let strings = values.map(|(key, s)| {
        let bytes: Vec<u8> = s
            .encode_utf16()
            .chain([0])
            .flat_map(u16::to_le_bytes)
            .collect();
        version_block(key, true, &bytes, &[])
    });
    let lang = version_block("040904B0", true, &[], &strings);
    let translation = version_block("Translation", false, &[9, 4, 176, 4], &[]);
    let v: Vec<u32> = version.split('.').map(|s| s.parse().unwrap()).collect();
    let high = v[0] << 16 | v[1];
    let low = v[2] << 16;
    let mut fixed = vec![];
    u32s(
        &mut fixed,
        &[
            0xfeef04bd, 0x10000, high, low, high, low, 0x3f, 0, 0x40004, 1, 0, 0, 0,
        ],
    );
    version_block(
        "VS_VERSION_INFO",
        false,
        &fixed,
        &[
            version_block("StringFileInfo", true, &[], &[lang]),
            version_block("VarFileInfo", true, &[], &[translation]),
        ],
    )
}
fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let mut res = vec![];
    record(&mut res, 0, 0, &[]);
    println!("cargo:rerun-if-changed=ui/snap.ico");
    let icon = include_bytes!("ui/snap.ico");
    let mut group = icon[..6].to_vec();
    let count = u16::from_le_bytes(icon[4..6].try_into().unwrap());
    for id in 1..=count {
        let start = 6 + 16 * (id - 1) as usize;
        let entry = &icon[start..start + 16];
        let size = u32::from_le_bytes(entry[8..12].try_into().unwrap()) as usize;
        let offset = u32::from_le_bytes(entry[12..16].try_into().unwrap()) as usize;
        record(&mut res, 3, id, &icon[offset..offset + size]);
        group.extend(&entry[..12]);
        u16s(&mut group, &[id]);
    }
    record(&mut res, 14, 1, &group);
    record(&mut res, 16, 1, &version_info());
    let path = out.join("snap.res");
    fs::write(&path, res).unwrap();
    println!("cargo:rustc-link-arg={}", path.display());
}
