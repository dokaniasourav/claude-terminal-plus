#!/usr/bin/with-contenv bashio

set -e
set -o pipefail

init_environment() {
    local data_home="/data/home"
    local config_dir="/data/.config"
    local cache_dir="/data/.cache"
    local state_dir="/data/.local/state"
    local claude_config_dir="/data/.config/claude"

    bashio::log.info "Initializing Claude Code environment in /data..."

    if ! mkdir -p "$data_home" "$config_dir/claude" "$cache_dir" "$state_dir" "/data/.local"; then
        bashio::log.error "Failed to create directories in /data"
        exit 1
    fi

    chmod 755 "$data_home" "$config_dir" "$cache_dir" "$state_dir" "$claude_config_dir"

    export HOME="$data_home"
    export XDG_CONFIG_HOME="$config_dir"
    export XDG_CACHE_HOME="$cache_dir"
    export XDG_STATE_HOME="$state_dir"
    export XDG_DATA_HOME="/data/.local/share"

    export ANTHROPIC_CONFIG_DIR="$claude_config_dir"
    export ANTHROPIC_HOME="/data"

    export PATH="$data_home/.local/bin:$PATH"

    prune_claude_versions

    prune_uv_cache

    if [ -f "/opt/scripts/tmux.conf" ]; then
        cp /opt/scripts/tmux.conf "$data_home/.tmux.conf"
        chmod 644 "$data_home/.tmux.conf"
    fi

    bashio::log.info "Environment initialized (HOME=${HOME})"
}

# Claude Code updates itself and leaves about 250 MB per old version behind.
prune_claude_versions() {
    local versions_dir="$XDG_DATA_HOME/claude/versions"
    [ -d "$versions_dir" ] || return 0

    local active newest="" entry pruned=0
    active=$(readlink -f "$HOME/.local/bin/claude" 2>/dev/null || true)
    for entry in "$versions_dir"/*; do
        [ -z "$newest" ] || [ "$entry" -nt "$newest" ] && newest="$entry"
    done

    for entry in "$versions_dir"/*; do
        [ -e "$entry" ] || continue
        [ "$entry" = "$active" ] && continue
        [ "$entry" = "$newest" ] && continue
        rm -rf "$entry"
        pruned=$((pruned + 1))
    done

    if [ "$pruned" -gt 0 ]; then
        bashio::log.info "Pruned $pruned old Claude Code version(s) from persistent storage"
    fi
}

start_version_pruner() {
    (
        while sleep 21600; do
            prune_claude_versions || true
        done
    ) &
}

prune_uv_cache() {
    command -v uv >/dev/null 2>&1 || return 0
    [ -d "$XDG_CACHE_HOME/uv" ] || return 0
    if ! timeout 60 uv cache prune >/dev/null 2>&1; then
        bashio::log.warning "Could not prune the uv cache; continuing"
    fi
}

setup_commands() {
    local entry name script
    for entry in \
        "welcome:/opt/scripts/welcome.sh" \
        "persist-install:/opt/scripts/persist-install.sh" \
        "ha-context:/opt/scripts/ha-context.sh" \
        "claude-doctor:/opt/scripts/health-check.sh" \
        "claude-login-url:/opt/scripts/claude-login-url.sh" \
        "login-url-watcher:/opt/scripts/login-url-watcher.sh"; do
        name="${entry%%:*}"
        script="${entry#*:}"
        if [ -f "$script" ]; then
            cp "$script" "/usr/local/bin/$name"
            chmod +x "/usr/local/bin/$name"
        else
            bashio::log.warning "Script not found: $script"
        fi
    done

    bashio::addon.version >/opt/scripts/addon-version 2>/dev/null ||
        echo "unknown" >/opt/scripts/addon-version
}

# An installed copy can still fail to start, for example after a libc change in the image.
native_claude_runs() {
    timeout 10 "$HOME/.local/bin/claude" --version >/dev/null 2>&1
}

ensure_native_claude_usable() {
    [ -x "$HOME/.local/bin/claude" ] || return 1
    if native_claude_runs; then
        return 0
    fi
    bashio::log.warning "Persistent Claude Code is present but fails to run (likely a libc mismatch); removing it and falling back to the bundled copy"
    rm -f "$HOME/.local/bin/claude"
    return 1
}

update_claude() {
    local native_usable=0
    ensure_native_claude_usable || native_usable=$?

    if [ "$(bashio::config 'claude_auto_update' 'true')" != "true" ]; then
        if [ "$native_usable" -eq 0 ]; then
            bashio::log.info "Claude auto-update disabled; using persistent Claude Code"
        else
            bashio::log.info "Claude auto-update disabled; using bundled Claude Code"
        fi
        return 0
    fi

    if [ "$native_usable" -eq 0 ]; then
        bashio::log.info "Persistent Claude Code found; checking for updates in background"
        (
            "$HOME/.local/bin/claude" update >/dev/null 2>&1 || true
            if [ -x "$HOME/.local/bin/claude" ] && ! native_claude_runs; then
                bashio::log.warning "Updated Claude Code no longer runs in this image; removing it and falling back to the bundled copy"
                rm -f "$HOME/.local/bin/claude"
            fi
            prune_claude_versions
        ) &
        return 0
    fi

    bashio::log.info "Installing persistent Claude Code into /data (background)..."
    (
        # Not "curl | bash": claude would inherit the pipe as stdin and can wait on it forever.
        installer=$(mktemp /tmp/claude-install.XXXXXX.sh)
        if curl -fsSL --connect-timeout 10 https://claude.ai/install.sh -o "$installer" &&
            bash "$installer" </dev/null >/dev/null 2>&1 &&
            [ -x "$HOME/.local/bin/claude" ] && native_claude_runs; then
            bashio::log.info "Persistent Claude Code installed: $("$HOME/.local/bin/claude" --version 2>/dev/null || echo 'version unknown')"
        else
            rm -f "$HOME/.local/bin/claude"
            bashio::log.warning "Native Claude Code install unavailable or unrunnable; using bundled copy"
        fi
        rm -f "$installer"
    ) &
}

check_cpu_features() {
    # Virtual machines often hide AVX, which the runtime inside Claude Code needs.
    if [ "$(uname -m)" = "x86_64" ] && ! grep -q avx /proc/cpuinfo; then
        bashio::log.warning "This CPU does not expose AVX — Claude Code will likely hang or crash on every invocation"
        bashio::log.warning "On a Proxmox/QEMU VM, set the VM's CPU type to 'host', then fully shut the VM down and start it again (a reboot is not enough)"
    fi
}

install_persistent_packages() {
    local persist_config="/data/persistent-packages.json"
    local apk_packages=""
    local pip_packages=""

    if bashio::config.has_value 'persistent_apk_packages'; then
        local config_apk
        config_apk=$(bashio::config 'persistent_apk_packages') || config_apk=""
        if [ -n "$config_apk" ] && [ "$config_apk" != "null" ]; then
            apk_packages="$config_apk"
        fi
    fi

    if bashio::config.has_value 'persistent_pip_packages'; then
        local config_pip
        config_pip=$(bashio::config 'persistent_pip_packages') || config_pip=""
        if [ -n "$config_pip" ] && [ "$config_pip" != "null" ]; then
            pip_packages="$config_pip"
        fi
    fi

    if [ -f "$persist_config" ]; then
        local local_apk local_pip
        local_apk=$(jq -r '.apk_packages | join(" ")' "$persist_config" 2>/dev/null || echo "")
        if [ -n "$local_apk" ]; then
            apk_packages="$apk_packages $local_apk"
        fi

        local_pip=$(jq -r '.pip_packages | join(" ")' "$persist_config" 2>/dev/null || echo "")
        if [ -n "$local_pip" ]; then
            pip_packages="$pip_packages $local_pip"
        fi
    fi

    apk_packages=$(echo "$apk_packages" | tr ' ' '\n' | sort -u | tr '\n' ' ' | xargs)
    pip_packages=$(echo "$pip_packages" | tr ' ' '\n' | sort -u | tr '\n' ' ' | xargs)

    if [ -n "$apk_packages" ]; then
        bashio::log.info "Installing persistent APK packages: $apk_packages"
        # shellcheck disable=SC2086
        if apk add --no-cache $apk_packages; then
            bashio::log.info "APK packages installed successfully"
        else
            bashio::log.warning "Some APK packages failed to install"
        fi
    fi

    if [ -n "$pip_packages" ]; then
        bashio::log.info "Installing persistent pip packages: $pip_packages"
        # shellcheck disable=SC2086
        if pip3 install --break-system-packages --no-cache-dir $pip_packages; then
            bashio::log.info "pip packages installed successfully"
        else
            bashio::log.warning "Some pip packages failed to install"
        fi
    fi
}

generate_ha_context() {
    if [ "$(bashio::config 'ha_smart_context' 'true')" != "true" ]; then
        bashio::log.info "HA Smart Context disabled in configuration"
        return 0
    fi

    if [ -f /usr/local/bin/ha-context ]; then
        bashio::log.info "Generating Home Assistant context in background"
        (/usr/local/bin/ha-context >/dev/null 2>&1 || true) &
    fi
}

start_login_url_watcher() {
    if [ -n "${CLAUDE_CODE_OAUTH_TOKEN:-}" ]; then
        bashio::log.info "Login URL watcher not needed (claude_code_oauth_token is set)"
        return 0
    fi
    if [ -f /usr/local/bin/login-url-watcher ]; then
        bashio::log.info "Starting login URL watcher in background"
        (/usr/local/bin/login-url-watcher >/dev/null 2>&1 || true) &
    fi
}

build_claude_flags() {
    local flags=""

    if [ "$(bashio::config 'dangerously_skip_permissions' 'false')" = "true" ]; then
        flags="--dangerously-skip-permissions"
    fi

    if [ "$(bashio::config 'enable_remote_control' 'false')" = "true" ]; then
        flags="${flags:+$flags }--remote-control 'Home Assistant'"
    fi

    local extra
    extra=$(bashio::config 'claude_extra_args' '') || extra=""
    if [ -n "$extra" ] && [ "$extra" != "null" ]; then
        flags="${flags:+$flags }$extra"
    fi

    echo "$flags"
}

get_working_directory() {
    local dir
    dir=$(bashio::config 'working_directory' '') || dir=""
    if [ -z "$dir" ] || [ "$dir" = "null" ]; then
        echo "/config"
        return 0
    fi
    if [ -d "$dir" ]; then
        echo "$dir"
    else
        bashio::log.warning "working_directory '$dir' does not exist; starting in /config instead"
        echo "/config"
    fi
}

export_oauth_token() {
    local token
    token=$(bashio::config 'claude_code_oauth_token' '') || token=""
    if [ -n "$token" ] && [ "$token" != "null" ]; then
        export CLAUDE_CODE_OAUTH_TOKEN="$token"
        bashio::log.info "CLAUDE_CODE_OAUTH_TOKEN set from add-on configuration"
    fi
}

start_tab_manager() {
    local workdir=$1 flags=$2 kind=claude
    [ "$(bashio::config 'auto_launch_claude' 'true')" = "true" ] || kind=shell

    mkdir -p /run/ctp
    printf '%s' "$flags" >/run/ctp/claude-flags

    local notify
    notify=$(bashio::config 'notify_service' '') || notify=""
    [ "$notify" = "null" ] && notify=""

    (
        export TERM=xterm-256color CTP_DEFAULT_FOLDER="$workdir" CTP_DEFAULT_KIND="$kind" CTP_NOTIFY_SERVICE="$notify"
        while true; do
            python3 /opt/scripts/server.py || true
            bashio::log.warning "Tab manager stopped; restarting it"
            sleep 2
        done
    ) &
}

warn_remote_control() {
    local flags="$1"
    [[ "$flags" == *"--remote-control"* ]] || return 0

    if [ "$(bashio::config 'auto_launch_claude' 'true')" != "true" ]; then
        bashio::log.warning "enable_remote_control has no effect in shell mode (auto_launch_claude=false); run 'claude --remote-control' yourself"
        return 0
    fi

    bashio::log.info "Remote Control enabled: the session appears as 'Home Assistant' in the Claude app and claude.ai/code"

    if bashio::config.has_value 'claude_code_oauth_token'; then
        bashio::log.warning "Remote Control requires a full claude.ai login; the claude_code_oauth_token from 'claude setup-token' cannot establish it. Claude will report this when it starts."
    fi

    if [[ "$flags" == *"--dangerously-skip-permissions"* ]]; then
        bashio::log.warning "dangerously_skip_permissions + Remote Control: any device signed in to this Claude account can drive an unprompted root shell with write access to /config."
    fi
}

# Only Home Assistant may connect, unless the user published the port or there is no Supervisor
# (a local test run).
start_ingress_proxy() {
    local open_gate=/run/claude-terminal/allow-any-client.conf
    rm -f "$open_gate"

    local allow_all=false host_port=""
    if [ -z "${SUPERVISOR_TOKEN:-}" ]; then
        allow_all=true
        bashio::log.info "No Supervisor: web terminal reachable from any address (local test run)"
    else
        host_port=$(bashio::addon.port 7681/tcp 2>/dev/null) || host_port=""
        if [[ "$host_port" =~ ^[0-9]+$ ]]; then
            allow_all=true
            bashio::log.warning "Port 7681 is published on the host (${host_port}): anyone who can reach it gets a root shell with no login (see DOCS.md)"
        fi
    fi

    if [ "$allow_all" = true ]; then
        mkdir -p "$(dirname "$open_gate")"
        echo 'allow all;' >"$open_gate"
    fi

    nginx -c /opt/scripts/nginx.conf ||
        bashio::exit.nok "nginx failed to start; the web terminal would be unreachable"
}

start_web_terminal() {
    local port=7682
    local flags
    flags=$(build_claude_flags)

    if [[ "$flags" == *"--dangerously-skip-permissions"* ]]; then
        bashio::log.warning "=========================================================="
        bashio::log.warning "dangerously_skip_permissions is ENABLED."
        bashio::log.warning "Claude will run tools without asking for confirmation."
        bashio::log.warning "It has write access to /config and can control Home"
        bashio::log.warning "Assistant through the Supervisor API and MCP."
        bashio::log.warning "=========================================================="
    fi

    warn_remote_control "$flags"

    local workdir
    workdir=$(get_working_directory)

    bashio::log.info "Starting web terminal on loopback port ${port}, served on 7681 via nginx (auto_launch_claude=$(bashio::config 'auto_launch_claude' 'true'))"

    local ttyd_theme='{"background":"#1a1b26","foreground":"#c0caf5","cursor":"#d97757","cursorAccent":"#1a1b26","selectionBackground":"#33467c","selectionForeground":"#c0caf5","black":"#15161e","red":"#f7768e","green":"#9ece6a","yellow":"#e0af68","blue":"#7aa2f7","magenta":"#bb9af7","cyan":"#7dcfff","white":"#a9b1d6","brightBlack":"#414868","brightRed":"#f7768e","brightGreen":"#9ece6a","brightYellow":"#e0af68","brightBlue":"#7aa2f7","brightMagenta":"#bb9af7","brightCyan":"#7dcfff","brightWhite":"#c0caf5"}'

    start_tab_manager "$workdir" "$flags"

    local index_args=()
    if [ -f /opt/ttyd/index.html ]; then
        index_args=(--index /opt/ttyd/index.html)
    else
        bashio::log.warning "Patched terminal page missing; serving ttyd's stock page (copy with Shift+drag)"
    fi

    exec ttyd \
        --port "${port}" \
        --interface lo \
        --writable \
        --url-arg \
        --ping-interval 30 \
        --client-option enableReconnect=true \
        --client-option reconnect=10 \
        --client-option reconnectInterval=5 \
        --client-option "theme=${ttyd_theme}" \
        --client-option macOptionClickForcesSelection=true \
        "${index_args[@]}" \
        /opt/scripts/attach.sh
}

setup_ha_mcp() {
    if [ -f "/opt/scripts/setup-ha-mcp.sh" ]; then
        bashio::log.info "Setting up Home Assistant MCP integration..."
        # shellcheck source=scripts/setup-ha-mcp.sh
        source /opt/scripts/setup-ha-mcp.sh
        configure_ha_mcp_server || bashio::log.warning "ha-mcp setup encountered issues but continuing..."
    fi
}

main() {
    bashio::log.info "Starting Claude Terminal Plus..."

    init_environment
    check_cpu_features
    export_oauth_token
    setup_commands
    update_claude
    start_version_pruner
    install_persistent_packages
    generate_ha_context
    start_login_url_watcher
    setup_ha_mcp
    start_ingress_proxy
    start_web_terminal
}

main "$@"
