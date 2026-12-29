#!/usr/bin/env bash
# Publish an Odak firmware build so the desktop app offers it as an update.
#
#   scripts/publish-firmware.sh <board> <version> <file.uf2> "<release notes>"
#   scripts/publish-firmware.sh v2 2.9.5 ../odak_embed-v2fix/build/ODAK.uf2 "Air Coach; measurement fix"
#   scripts/publish-firmware.sh v2-lite 2.9.34 ../odak_embed/build-lite/ODAK.uf2 "First version for the Odak Lite"
#
# v2-lite is the Odak Lite: its own releases and its own entry in the list, so the two models can get
# different versions. The app never offers one model the firmware of the other. Build it with
# -DODAK_MODEL=LITE.
#
# It uploads the file to a GitHub release (tag firmware-<board>-<version>, not marked latest, so app
# releases stay "latest"), then updates firmware/firmware.json. Commit and push that file to main:
# the app reads the list from there. Needs: gh (logged in), node, sha256sum.
set -euo pipefail

REPO=mountainlabs-dev/mountainlabs-app
die() { echo "error: $*" >&2; exit 1; }

[ $# -ge 3 ] || die "usage: $0 <v1|v2|v2-lite> <version> <file.uf2> \"<notes>\""
board=$1 version=$2 uf2=$3 notes=${4:-}

[[ $board =~ ^v[0-9]+(-lite)?$ ]] || die "board must look like v1, v2 or v2-lite"
[[ $version =~ ^[0-9]+\.[0-9]+(\.[0-9]+)?$ ]] || die "version must look like 2.9 or 2.9.5"
[ "v${version%%.*}" = "${board%-lite}" ] || die "firmware $version is for board v${version%%.*}, not $board"
[ -f "$uf2" ] || die "no such file: $uf2"
# Every UF2 block starts with the magic "UF2\n"
[ "$(head -c 4 "$uf2")" = "$(printf 'UF2\n')" ] || die "$uf2 is not a UF2 firmware image"


tag="firmware-$board-$version"
name="odak-$board-$version.uf2"
title="Odak firmware $version ($board board)"
if [[ $board == *-lite ]]; then
  name="odak-lite-${board%-lite}-$version.uf2"
  title="Odak Lite firmware $version"
fi

# The file says what it is (ODAK_FIRMWARE_MARK in the firmware, from 2.9.34 on): it must be this board,
# model and version. Only older firmware for a standard Odak may have no mark. The image is the 256
# bytes in each UF2 block, joined.
[[ $board == *-lite ]] && model=LITE || model=STANDARD
mark=$(UF2="$uf2" node -e '
  const d = require("fs").readFileSync(process.env.UF2);
  const parts = [];
  for (let at = 0; at + 512 <= d.length; at += 512) parts.push(d.subarray(at + 32, at + 32 + d.readUInt32LE(at + 16)));
  console.log((/ODAK-FW;[^\0\n]*;/.exec(Buffer.concat(parts).toString("latin1")) || [""])[0]);
')
want="ODAK-FW;board=${board%-lite};model=$model;version=$version;"
IFS=. read -r major minor patch <<< "$version"
marked=$(( 10#$major * 1000000 + 10#$minor * 1000 + 10#${patch:-0} >= 2009034 ))   # 2.9.34 or later
if [ -n "$mark" ] || [ "$model" = LITE ] || [ "$marked" = 1 ]; then
  [ "$mark" = "$want" ] || die "$uf2 is marked '${mark:-nothing}', expected '$want'"
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp "$uf2" "$work/$name"
sha=$(sha256sum "$work/$name" | cut -d' ' -f1)
url="https://github.com/$REPO/releases/download/$tag/$name"
today=$(date +%Y-%m-%d)

echo "Publishing $name ($sha) as $tag"
gh release create "$tag" --repo "$REPO" --latest=false \
  --title "$title" --notes "${notes:-$title}" \
  "$work/$name"

list="$(dirname "$0")/../firmware/firmware.json"
BOARD="$board" VERSION="$version" URL="$url" SHA="$sha" DATE="$today" NOTES="$notes" LIST="$list" node -e '
  const fs = require("fs");
  const e = process.env;
  const list = fs.existsSync(e.LIST) ? JSON.parse(fs.readFileSync(e.LIST, "utf8")) : { boards: {} };
  list.boards = list.boards || {};
  list.boards[e.BOARD] = {
    name: e.BOARD === "v1" ? "Original board" : e.BOARD === "v2" ? "New board" : e.BOARD === "v2-lite" ? "Odak Lite" : `Board ${e.BOARD}`,
    version: e.VERSION, date: e.DATE, url: e.URL, sha256: e.SHA, notes: e.NOTES,
  };
  fs.writeFileSync(e.LIST, JSON.stringify(list, null, 2) + "\n");
'
echo "Updated firmware/firmware.json. Now: git add firmware/firmware.json && git commit -m \"Firmware $board $version\" && git push"
