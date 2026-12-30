#!/bin/sh
# Offline artwork build. Use VectorCraft CLI 0.27.0 and PhotoCraft CLI 0.24.6.
set -eu
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
for art in flight buzzer; do
  vectorcraft-cli convert "$art.svg" "$work/ink.png" --scale 1
  photocraft-cli run "$work/ink.png" --no-gpu --cmd image.adjustments.gradientMap \
    --params '{"stops":[[0,"#111326"],[0.067,"#111326"],[0.333,"#eb4223"],[0.6,"#ffad23"],[1,"#fff7df"]]}' \
    --metadata none --out "$work/$art.png"
  mv "$work/$art.png" "$art.png"
done
