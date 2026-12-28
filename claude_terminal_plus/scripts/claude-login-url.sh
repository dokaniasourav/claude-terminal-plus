#!/bin/bash

output_file="${1:-/config/claude-login-url.txt}"
url=$(/opt/scripts/find-login-url.sh)

if [ -z "$url" ]; then
    echo "No login URL found in any tab." >&2
    echo "Start the login in Claude first (run /login), then run this command again." >&2
    exit 1
fi

(umask 077 && printf '%s\n' "$url" >"$output_file")

echo "Login URL saved to: $output_file"
echo "Open it with the Home Assistant File Editor (or over Samba), copy the"
echo "whole line into your browser, and authorize. Delete the file afterwards."
