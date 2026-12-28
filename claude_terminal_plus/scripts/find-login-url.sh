#!/bin/bash
# Prints the newest Claude sign-in link shown in any tab. Claude breaks the link over several
# lines, so the lines are joined up to the next blank one.

for session in $(tmux list-sessions -F '#{session_name}' 2>/dev/null); do
    tmux capture-pane -p -J -t "=$session:" -S -500 2>/dev/null
    echo
done | awk '
    function finish() {
        if (url ~ /\/oauth\/authorize/) found = url
        url = ""
        is_collecting = 0
    }
    /https:\/\/(claude\.(com|ai)|console\.anthropic\.com|platform\.claude\.com)/ {
        finish()
        match($0, /https:\/\/[A-Za-z0-9._~:\/?#@!$&()*+,;=%-]*/)
        url = substr($0, RSTART, RLENGTH)
        is_collecting = 1
        next
    }
    is_collecting {
        if (NF == 0) finish()
        else if (match($0, /[A-Za-z0-9._~:\/?#@!$&()*+,;=%-]+/)) url = url substr($0, RSTART, RLENGTH)
    }
    END { finish(); print found }
'
