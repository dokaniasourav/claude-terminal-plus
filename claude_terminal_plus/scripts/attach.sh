#!/bin/bash

tab_id="${1:-}"
if [[ $# -ne 1 || ! "$tab_id" =~ ^t[0-9a-f]{8}$ ]]; then
    echo "Unknown tab."
    sleep 3
    exit 1
fi
if ! curl -fsS -m 15 -X POST "http://127.0.0.1:7683/internal/wake/$tab_id" >/dev/null 2>&1; then
    echo "This tab is closed or could not be started."
    sleep 3
    exit 1
fi
exec tmux attach-session -t "=$tab_id"
