#!/bin/bash
# Claude Code hook. It must print nothing and never fail, or it would disturb Claude.

[ -n "${CTP_TAB:-}" ] || exit 0
curl -s -m 2 -X POST -H 'Content-Type: application/json' --data-binary @- \
    "http://127.0.0.1:7683/internal/event/$CTP_TAB" >/dev/null 2>&1
exit 0
