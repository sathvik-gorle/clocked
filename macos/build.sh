#!/bin/bash
# Builds macos/build/Clocked.app — no Xcode needed, only the Command Line Tools.
#
#   ./macos/build.sh
#
# Config (all public values): NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY
# and optional CLOCKED_WEB_URL are taken from the environment, else from the
# project's .env.local. They are written to Contents/Resources/Config.plist.
# Without them the app asks for the values on first run.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
OUT="$HERE/build"
APP="$OUT/Clocked.app"
VERSION="1.0.0"

# ── config ──
read_env() { # read_env KEY → value from .env.local (last match, quotes stripped)
  local file="$ROOT/.env.local"
  [ -f "$file" ] || return 0
  grep -E "^[[:space:]]*(export[[:space:]]+)?$1=" "$file" | tail -n 1 | sed -E "s/^[^=]*=//; s/^[\"']//; s/[\"'][[:space:]]*$//; s/[[:space:]]+$//"
}
SUPABASE_URL="${NEXT_PUBLIC_SUPABASE_URL:-$(read_env NEXT_PUBLIC_SUPABASE_URL)}"
SUPABASE_ANON_KEY="${NEXT_PUBLIC_SUPABASE_ANON_KEY:-$(read_env NEXT_PUBLIC_SUPABASE_ANON_KEY)}"
WEB_URL="${CLOCKED_WEB_URL:-$(read_env CLOCKED_WEB_URL)}"

# ── compile ──
echo "› swift build -c release"
cd "$HERE"
swift build -c release
BIN="$(swift build -c release --show-bin-path)/Clocked"

# ── bundle ──
echo "› assembling $APP"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN" "$APP/Contents/MacOS/Clocked"

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>app.clocked.menubar</string>
  <key>CFBundleName</key><string>Clocked</string>
  <key>CFBundleDisplayName</key><string>clocked.</string>
  <key>CFBundleExecutable</key><string>Clocked</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>LSUIElement</key><true/>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key>
  <dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict>
</plist>
PLIST

# Icon: public/icons/icon-512.png → AppIcon.icns
ICONSET="$(mktemp -d)/AppIcon.iconset"
mkdir -p "$ICONSET"
SRC="$ROOT/public/icons/icon-512.png"
for spec in 16:16x16 32:16x16@2x 32:32x32 64:32x32@2x 128:128x128 256:128x128@2x 256:256x256 512:256x256@2x 512:512x512; do
  size="${spec%%:*}"; name="${spec#*:}"
  sips -z "$size" "$size" "$SRC" --out "$ICONSET/icon_$name.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"
rm -rf "$(dirname "$ICONSET")"

# Config.plist (only when the Supabase values are known)
if [ -n "$SUPABASE_URL" ] && [ -n "$SUPABASE_ANON_KEY" ]; then
  CFG="$APP/Contents/Resources/Config.plist"
  plutil -create xml1 "$CFG"
  plutil -insert SupabaseURL -string "$SUPABASE_URL" "$CFG"
  plutil -insert SupabaseAnonKey -string "$SUPABASE_ANON_KEY" "$CFG"
  [ -n "$WEB_URL" ] && plutil -insert WebURL -string "$WEB_URL" "$CFG"
  echo "› bundled config for $SUPABASE_URL${WEB_URL:+ (web: $WEB_URL)}"
else
  echo "› no Supabase config found (.env.local or environment): the app will ask on first run"
fi

# ── sign (ad hoc) ──
codesign --force --deep --sign - --identifier app.clocked.menubar "$APP"
codesign --verify --strict "$APP"
echo "✓ $APP"
