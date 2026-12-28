#!/bin/bash

session_file="/data/tabs/$CTP_TAB.session"
tab_url="http://127.0.0.1:7683/internal"
mode="$CTP_KIND"

has_transcript() {
    [ -n "$(find "$HOME/.claude/projects" -name "$1.jsonl" -print -quit 2>/dev/null)" ]
}

run_claude() {
    local session_id="" flags
    [ -f "$session_file" ] && session_id=$(<"$session_file")
    flags=$(cat /run/ctp/claude-flags 2>/dev/null)
    # The flags come from the app settings and may contain quoted arguments.
    eval "set -- $flags"
    set -- --settings /opt/scripts/claude-hooks.json "$@"
    if [ -n "$session_id" ] && has_transcript "$session_id"; then
        set -- --resume "$session_id" "$@"
    elif [ "$mode" = "resume" ]; then
        set -- --resume "$@"
    fi
    claude "$@"
}

while true; do
    if [ "$mode" = "shell" ]; then
        welcome --shell
        program="Shell"
    else
        run_claude
        program="Claude"
    fi
    curl -s -m 2 -X POST "$tab_url/exited/$CTP_TAB" >/dev/null 2>&1
    printf '\n\033[38;5;167m%s exited.\033[0m  [c] Claude   [s] shell   [x] close tab\n' "$program"
    while true; do
        read -rsn1 key || exit 0
        case "$key" in
            c | C) mode="claude" && break ;;
            s | S) mode="shell" && break ;;
            x | X) curl -s -m 5 -X POST "$tab_url/close/$CTP_TAB" >/dev/null 2>&1 && exit 0 ;;
            *) ;;
        esac
    done
    clear
done
