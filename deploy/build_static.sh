#!/usr/bin/env sh
# Build the static frontend for a static host (Render static site, or any other).
#
#   BHOOTTRACE_API_BASE=https://<backend>.onrender.com sh deploy/build_static.sh
#
# Output: ./public  (index.html at the root, everything else under /static/, so the
# absolute /static/... paths used by index.html resolve exactly as they do when
# server.py serves the game itself). Only config.js differs: it points the game at
# the backend. Leave BHOOTTRACE_API_BASE unset for a same-origin build.
set -eu

SRC="bhoottrace/static"
OUT="public"
API_BASE="${BHOOTTRACE_API_BASE:-}"
API_BASE="${API_BASE%/}"

# The value is written into a script, so accept only a plain origin.
if [ -n "$API_BASE" ]; then
  if ! printf '%s' "$API_BASE" | grep -Eq '^https?://[A-Za-z0-9.-]+(:[0-9]+)?$'; then
    echo "BHOOTTRACE_API_BASE must be an origin such as https://example.onrender.com" >&2
    exit 1
  fi
fi

rm -rf "$OUT"
mkdir -p "$OUT/static"
cp -R "$SRC/." "$OUT/static/"
rm -f "$OUT/static/scene.js" "$OUT/static/sound.js"   # legacy 2D prototype, not loaded by index.html
cp "$SRC/index.html" "$OUT/index.html"

printf '%s\n' \
  '// Written by deploy/build_static.sh. The backend origin for this build; no secrets.' \
  "window.BHOOTTRACE_API_BASE = \"$API_BASE\";" \
  > "$OUT/static/config.js"

echo "Built $OUT/ ($(find "$OUT" -type f | wc -l | tr -d ' ') files), API base: ${API_BASE:-<same origin>}"
