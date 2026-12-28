#!/bin/bash

set -euo pipefail

out="${1:-/opt/ttyd/index.html}"
extras="${2:-/opt/scripts/terminal-page.js}"
port=7699

work=$(mktemp -d)
ttyd --port "$port" --interface lo true >/dev/null 2>&1 &
ttyd_pid=$!
trap 'kill "$ttyd_pid" 2>/dev/null || true; rm -rf "$work"' EXIT

for _ in $(seq 1 50); do
    if curl -fsS -o "$work/stock.html" "http://127.0.0.1:${port}/" 2>/dev/null; then
        break
    fi
    sleep 0.2
done

if [ ! -s "$work/stock.html" ]; then
    echo "build-terminal-page: could not fetch ttyd's built-in page" >&2
    exit 1
fi
if [ "$(grep -o '</body>' "$work/stock.html" | wc -l)" -ne 1 ]; then
    echo "build-terminal-page: expected exactly one </body> in ttyd's page" >&2
    exit 1
fi
if ! grep -q 'window.term=' "$work/stock.html"; then
    echo "build-terminal-page: ttyd's page no longer exposes window.term" >&2
    exit 1
fi
if grep -qi '</script' "$extras"; then
    echo "build-terminal-page: $extras must not contain '</script'" >&2
    exit 1
fi

mkdir -p "$(dirname "$out")"
python3 - "$work/stock.html" "$extras" "$out" <<'PY'
import sys
stock, extras, out = sys.argv[1:4]
html = open(stock, encoding="utf-8").read()
js = open(extras, encoding="utf-8").read()
open(out, "w", encoding="utf-8").write(
    html.replace("</body>", "<script>\n" + js + "</script></body>", 1))
PY

echo "build-terminal-page: wrote $out ($(wc -c <"$out") bytes)"
