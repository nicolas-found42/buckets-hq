#!/bin/zsh
# Double-click to open Buckets HQ. The first time, it builds the app and adds it to Applications and the Dock.
cd "$(dirname "$0")" || exit 1
APP="/Applications/Buckets HQ.app"
if [ ! -d "$APP" ]; then
  if ! PATH="/opt/homebrew/bin:/usr/local/bin:$PATH" command -v node >/dev/null; then echo "Node.js is not installed. Get it from https://nodejs.org, then try again."; read -k1; exit 1; fi
  echo "Building the app. This takes about half a minute."
  zsh app/build.sh || { read -k1 "?It didn't work. Press any key to close."; exit 1; }
  zsh app/dock.sh
fi
open "$APP"
