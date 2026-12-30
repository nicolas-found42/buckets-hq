#!/bin/sh
# Offline texture build with PhotoCraft CLI 0.24.6 (https://github.com/storytold/photocraft).
# Fixed seeds, so the same files come out every time. Studio only needs the finished PNGs.
set -eu
cd "$(dirname "$0")"
pc=${PHOTOCRAFT_CLI:-photocraft-cli}
sheet() { # name, size, then the filter commands
  name=$1; size=$2; shift 2
  "$pc" run --new "$size" --no-gpu "$@" --cmd image.mode.grayscale --metadata none --out "$name.png" >/dev/null
}
wide='{"width":1240,"height":1510,"background":"#808080"}'
page='{"width":1080,"height":1350,"background":"#808080"}'
tile='{"width":400,"height":400,"background":"#ffffff"}'
# White specks where wood type missed the ink. Screened over the page.
sheet wear "$wide" \
  --cmd filter.noise.addNoise --params '{"amount":300,"distribution":"gaussian","monochromatic":true,"seed":7}' \
  --cmd filter.blur.gaussianBlur --params '{"radius":2.6}' \
  --cmd image.adjustments.threshold --params '{"level":156}' \
  --cmd image.crop --params '{"x":80,"y":80,"width":1080,"height":1350}'
# Loose toner and drum marks from a tired photocopier. Multiplied over the page.
sheet toner "$page" \
  --cmd filter.render.fibers --params '{"variance":22,"strength":30,"seed":11}' \
  --cmd filter.noise.addNoise --params '{"amount":70,"distribution":"gaussian","monochromatic":true,"seed":5}' \
  --cmd filter.blur.gaussianBlur --params '{"radius":0.8}' \
  --cmd image.adjustments.threshold --params '{"level":16}'
# Soft uncoated paper. Multiplied over the page and repeated.
sheet paper "$tile" \
  --cmd filter.noise.addNoise --params '{"amount":46,"distribution":"gaussian","monochromatic":true,"seed":9}' \
  --cmd filter.blur.gaussianBlur --params '{"radius":0.7}' \
  --cmd image.adjustments.posterize --params '{"levels":40}'
