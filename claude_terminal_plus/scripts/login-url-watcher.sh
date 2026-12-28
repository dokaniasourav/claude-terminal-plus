#!/bin/bash

NOTIFICATION_ID="claude_login_url"
POLL_INTERVAL=3

is_logged_in() {
    local cred="$HOME/.claude/.credentials.json"
    [ -f "$cred" ] || return 1
    local expires_at
    expires_at=$(jq -r '.claudeAiOauth.expiresAt // empty' "$cred" 2>/dev/null)
    [ -n "$expires_at" ] && [ "$expires_at" -gt "$(($(date +%s) * 1000))" ] 2>/dev/null
}

notify() {
    local url="$1"
    curl -s -X POST \
        -H "Authorization: Bearer ${SUPERVISOR_TOKEN}" \
        -H "Content-Type: application/json" \
        -d "$(jq -n --arg msg "[Click here to authorize Claude Code]($url)

If it doesn't open the right app, copy this link instead:
$url" --arg id "$NOTIFICATION_ID" \
            '{title: "Claude Code login", message: $msg, notification_id: $id}')" \
        http://supervisor/core/api/services/persistent_notification/create >/dev/null 2>&1
}

dismiss() {
    curl -s -X POST \
        -H "Authorization: Bearer ${SUPERVISOR_TOKEN}" \
        -H "Content-Type: application/json" \
        -d "$(jq -n --arg id "$NOTIFICATION_ID" '{notification_id: $id}')" \
        http://supervisor/core/api/services/persistent_notification/dismiss >/dev/null 2>&1
}

# A link from before a restart belongs to a Claude process that no longer exists.
dismiss

last_url=""
notified=0

while true; do
    if tmux list-sessions >/dev/null 2>&1; then
        if is_logged_in; then
            if [ "$notified" = "1" ]; then
                dismiss
                notified=0
                last_url=""
            fi
        else
            url=$(/opt/scripts/find-login-url.sh)
            if [ -n "$url" ] && [ "$url" != "$last_url" ]; then
                notify "$url"
                last_url="$url"
                notified=1
            fi
        fi
    fi
    sleep "$POLL_INTERVAL"
done
