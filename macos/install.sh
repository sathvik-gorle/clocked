#!/bin/bash
# Installs the clocked. menu bar app into /Applications.
#
# The app is not notarised by Apple (that needs a paid developer account), so a copy
# downloaded with a browser is blocked by Gatekeeper. Downloading it here with curl and
# clearing the quarantine flag avoids that. Read this script before running it.
set -euo pipefail

URL="https://github.com/sathvik-gorle/clocked/releases/latest/download/Clocked.zip"
APP="/Applications/Clocked.app"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

if [ "$(uname -m)" != "arm64" ]; then
  echo "This build is for Apple Silicon Macs. On an Intel Mac, build from source: ./macos/build.sh" >&2
  exit 1
fi

echo "Downloading clocked. …"
curl -fsSL "$URL" -o "$TMP/Clocked.zip"
ditto -x -k "$TMP/Clocked.zip" "$TMP"

pkill -x Clocked 2>/dev/null || true
if [ -d "$APP" ]; then rm -rf "$APP"; fi
ditto "$TMP/Clocked.app" "$APP"
xattr -dr com.apple.quarantine "$APP" 2>/dev/null || true

open "$APP"
echo "Installed. Look for the timer icon in your menu bar and sign in with your clocked. account."
