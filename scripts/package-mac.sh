#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
npm run build
runtime="${ELECTRON_APP:-$HOME/.zcode-pet/runtime/electron-45.6.1/Electron.app}"
app="release/Agent Pet.app"
contents="$app/Contents"
resources="$contents/Resources"
mkdir -p release
if [ -d "$app" ]; then mv "$app" dist/previous.app; fi
ditto "$runtime" "$app"
mv "$contents/MacOS/Electron" "$contents/MacOS/Agent Pet"
swiftc -O scripts/locate-session.swift -o "$contents/MacOS/AgentPetLocate"
codesign --force --sign - "$contents/MacOS/AgentPetLocate"
mv "$resources/default_app.asar" dist/default_app.asar
ditto plugins/zcode-pet/app "$resources/app"
echo '{"name":"agent-pet","productName":"Agent Pet","version":"0.2.1","main":"main.cjs"}' > "$resources/app/package.json"
plist="$contents/Info.plist"
for name in CFBundleExecutable CFBundleName CFBundleDisplayName; do
  plutil -replace "$name" -string "Agent Pet" "$plist"
done
plutil -replace CFBundleIdentifier -string local.agentpet.desktop "$plist"
plutil -replace NSAppleEventsUsageDescription -string "点击会话时，定位并选中终端中对应的标签页。" "$plist"
plutil -replace LSUIElement -bool true "$plist"
plutil -replace CFBundleShortVersionString -string 0.2.1 "$plist"
plutil -replace CFBundleVersion -string 1 "$plist"
mkdir dist/pet.iconset
for size in 16 32 128 256 512; do
  for factor in 1 2; do
    px=$((size*factor))
    suffix=""
    if [ "$factor" = 2 ]; then suffix="@2x"; fi
    sips -z "$px" "$px" pets/fox/fox.png --out "dist/pet.iconset/icon_${size}x${size}${suffix}.png" >/dev/null
  done
done
iconutil -c icns dist/pet.iconset -o "$resources/pet.icns"
plutil -replace CFBundleIconFile -string pet.icns "$plist"
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict "$app"
