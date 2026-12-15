#!/bin/sh
# Renders the PNG app icons from the SVG sources in public/icons/ (needs librsvg: `brew install librsvg`).
# Edit icon.svg / icon-maskable.svg, then run: sh scripts/build-app-icons.sh
set -e
cd "$(dirname "$0")/../public/icons"
rsvg-convert -w 192 -h 192 icon.svg -o icon-192.png
rsvg-convert -w 512 -h 512 icon.svg -o icon-512.png
rsvg-convert -w 512 -h 512 icon-maskable.svg -o icon-maskable-512.png
echo "Rendered icon-192.png, icon-512.png, icon-maskable-512.png"
