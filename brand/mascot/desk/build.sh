#!/usr/bin/env bash
# Rebuilds the printable parts (stl/) and the pictures (renders/) from kioskito-desk.scad,
# with OpenSCAD in Docker. Extra arguments go to OpenSCAD: ./build.sh -D U=110
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p stl renders
scad() { docker run --rm -v "$PWD":/w -w /w openscad/openscad:trixie openscad --backend=manifold "$@" kioskito-desk.scad; }
for part in body head_front head_back glass; do
  scad -D "part=\"$part\"" --export-format binstl -o "/w/stl/kioskito-desk-$part.stl" "${@}" 2>&1 | grep -iE '^(error|warning)' || true
done
# The board and its plug must not run into the head: this must come out empty.
if scad -D 'part="clash"' --export-format binstl -o /w/stl/.clash.stl "${@}" 2>&1 | grep -q 'Current top level object is empty'; then echo 'fit: the board and its plug clear the head'; else
  echo 'fit: check stl/.clash.stl (only a sliver of zero thickness, where the LCD touches the shell, is expected)'; fi
rm -f stl/.clash.stl
scad -D 'part="all"' -o /w/renders/kioskito-desk-front.png --imgsize=1200,1500 --camera=0,0,55,75,0,-25,330 --colorscheme=Tomorrow "${@}" >/dev/null 2>&1
scad -D 'part="all"' -o /w/renders/kioskito-desk-back.png --imgsize=1200,1500 --camera=0,0,55,70,0,215,330 --colorscheme=Tomorrow "${@}" >/dev/null 2>&1
scad -D 'part="exploded"' -o /w/renders/kioskito-desk-exploded.png --imgsize=1600,1300 --camera=0,0,62,72,0,-55,420 --colorscheme=Tomorrow "${@}" >/dev/null 2>&1
ls -la stl renders
