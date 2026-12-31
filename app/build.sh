#!/bin/zsh
# Builds Buckets HQ.app from this folder.
#   app/build.sh                 build it and put it in Applications
#   app/build.sh <path.app>      build it and put it there
#   app/build.sh --hash          print which version of the app's own code this folder has
set -euo pipefail
HERE="${0:A:h}"; ROOT="${HERE:h}"
HASH="$(cd "$HERE" && cat *.swift build.sh AppIcon.icns menubar*.png | shasum | cut -c1-16)"
[[ "${1:-}" == --hash ]] && { echo "$HASH"; exit 0; }
DEST="${1:-/Applications/Buckets HQ.app}"
# Keep an existing HQ installation's identity when rebuilding from a fresh checkout.
BUNDLE_ID=com.example.bucketshq
PREVIOUS="$DEST/Contents/Info.plist"
if [[ -f "$PREVIOUS" && "$(plutil -extract CFBundleExecutable raw "$PREVIOUS" 2>/dev/null)" == BucketsHQ ]]; then
  BUNDLE_ID="$(plutil -extract CFBundleIdentifier raw "$PREVIOUS")"
  [[ "$BUNDLE_ID" =~ '^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$' ]] || { echo "Invalid existing app identifier." >&2; exit 1; }
fi
command -v swiftc >/dev/null || { echo "Xcode's command line tools are missing. In Terminal, run: xcode-select --install"; exit 1; }
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
NEW="$WORK/Buckets HQ.app"; mkdir -p "$NEW/Contents/MacOS" "$NEW/Contents/Resources"
swiftc -O -swift-version 5 -target "$(uname -m)-apple-macos15.0" -o "$NEW/Contents/MacOS/BucketsHQ" "$HERE"/*.swift
cp "$HERE/AppIcon.icns" "$HERE"/menubar*.png "$NEW/Contents/Resources/"
PLIST="$NEW/Contents/Info.plist"
cat > "$PLIST" <<'P'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleExecutable</key><string>BucketsHQ</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>Buckets HQ</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>15.0</string>
  <key>NSAppSleepDisabled</key><true/>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSDocumentsFolderUsageDescription</key><string>Your posts, ideas and photos are in the buckets-hq folder.</string>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
P
plutil -insert CFBundleIdentifier -string "$BUNDLE_ID" "$PLIST"
plutil -insert HQFolder -string "$ROOT" "$PLIST"; plutil -insert HQSource -string "$HASH" "$PLIST"
# Signed for this Mac only. The fixed identifier keeps the folder permission when the app rebuilds itself.
codesign --force --sign - --requirements "=designated => identifier \"$BUNDLE_ID\"" "$NEW"
# The old one steps aside only when the new one is complete.
OLD="$WORK/old.app"; [[ -e "$DEST" ]] && mv "$DEST" "$OLD"
if ! mv "$NEW" "$DEST"; then [[ -e "$OLD" ]] && mv "$OLD" "$DEST"; exit 1; fi
echo "Built $DEST"
