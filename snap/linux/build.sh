#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
id=io.github.snapmusic.Snap
arch=$(flatpak --default-arch)
out=${1:-"../release/Snap-0.13-Linux-$arch.flatpak"}
mkdir -p "$(dirname "$out")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
stage=$tmp/stage
files=$stage/files
app=$files/share/snap
mkdir -p "$stage/var" "$files/bin" "$app/ui" "$files/share/applications" \
    "$files/share/icons/hicolor/256x256/apps" "$files/share/licenses/$id"
cp ui/* "$app/ui/"
cp linux/snap.py linux/cloud.py "$app/"
cp licenses/* linux/LICENSE "$files/share/licenses/$id/"
cp "linux/$id.desktop" "$files/share/applications/"
cp linux/snap.png "$files/share/icons/hicolor/256x256/apps/$id.png"
printf '%s\n' '#!/bin/sh' 'exec /usr/bin/python3 -B /app/share/snap/snap.py "$@"' > "$files/bin/snap-music"
chmod +x "$files/bin/snap-music"
cat > "$stage/metadata" <<EOF
[Application]
name=$id
runtime=org.gnome.Platform/$arch/50
sdk=org.gnome.Sdk/$arch/50
EOF
flatpak build-finish --command=snap-music --share=network --share=ipc \
  --socket=wayland --socket=fallback-x11 --socket=pulseaudio --device=dri "$stage"
flatpak build-export "$tmp/repo" "$stage" stable
flatpak build-bundle --runtime-repo=https://dl.flathub.org/repo/flathub.flatpakrepo \
  "$tmp/repo" "$out" "$id" stable
sha256sum "$out"
