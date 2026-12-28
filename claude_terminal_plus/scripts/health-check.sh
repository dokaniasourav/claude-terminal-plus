#!/usr/bin/with-contenv bashio

check_system_resources() {
    bashio::log.info "=== System Resources Check ==="

    local mem_total mem_free
    mem_total=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
    mem_free=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo)
    bashio::log.info "Memory: ${mem_free}MB free of ${mem_total}MB total"

    if [ "$mem_free" -lt 256 ]; then
        bashio::log.error "Low memory warning: Less than 256MB available"
        bashio::log.info "This may cause installation or runtime issues"
    fi

    local disk_free
    disk_free=$(df -m /data | tail -1 | awk '{print $4}')
    bashio::log.info "Disk space in /data: ${disk_free}MB free"

    if [ "$disk_free" -lt 100 ]; then
        bashio::log.error "Low disk space warning: Less than 100MB in /data"
    fi
}

check_cpu_capabilities() {
    bashio::log.info "=== CPU Capability Check ==="

    if [ "$(uname -m)" != "x86_64" ]; then
        bashio::log.info "Architecture $(uname -m): AVX check not applicable ✓"
        return 0
    fi

    if grep -q avx /proc/cpuinfo; then
        bashio::log.info "CPU exposes AVX ✓"
    else
        bashio::log.error "CPU does not expose AVX ✗"
        bashio::log.info "Claude Code's runtime (Bun) requires AVX; without it every"
        bashio::log.info "claude invocation hangs at 100% CPU or crashes with SIGILL."
        bashio::log.info "On a VM this usually means the hypervisor hides the host CPU:"
        bashio::log.info "  • Proxmox/QEMU: set the VM's CPU type to 'host' (not kvm64/qemu64),"
        bashio::log.info "    then fully shut the VM down and start it (a reboot is not enough)"
        bashio::log.info "  • Other hypervisors: enable host CPU passthrough"
        return 1
    fi
}

check_directory_permissions() {
    bashio::log.info "=== Directory Permissions Check ==="

    if [ -w "/data" ]; then
        bashio::log.info "/data directory: Writable ✓"
    else
        bashio::log.error "/data directory: Not writable ✗"
        return 1
    fi

    local test_dir="/data/.test_$$"
    if mkdir -p "$test_dir" 2>/dev/null; then
        bashio::log.info "Can create directories in /data ✓"
        rmdir "$test_dir"
    else
        bashio::log.error "Cannot create directories in /data ✗"
        return 1
    fi
}

check_node_installation() {
    bashio::log.info "=== Node.js Installation Check ==="

    if command -v node >/dev/null 2>&1; then
        local node_version
        node_version=$(node --version)
        bashio::log.info "Node.js installed: $node_version ✓"
    else
        bashio::log.error "Node.js not found ✗"
        return 1
    fi

    if command -v npm >/dev/null 2>&1; then
        local npm_version
        npm_version=$(npm --version)
        bashio::log.info "npm installed: $npm_version ✓"
    else
        bashio::log.error "npm not found ✗"
        return 1
    fi
}

check_claude_cli() {
    bashio::log.info "=== Claude CLI Check ==="

    local claude_path
    if ! claude_path=$(command -v claude 2>/dev/null); then
        bashio::log.error "Claude CLI not found ✗"
        bashio::log.info "Restart the add-on: startup installs the persistent build into /data and falls back to the bundled copy at /usr/local/bin/claude"
        return 1
    fi

    bashio::log.info "Claude CLI found at: ${claude_path} ✓"

    if [ ! -x "$claude_path" ]; then
        bashio::log.error "Claude CLI is not executable ✗"
        return 1
    fi

    if timeout 10 "$claude_path" --version >/dev/null 2>&1; then
        bashio::log.info "Claude CLI runs: $("$claude_path" --version 2>/dev/null) ✓"
    else
        bashio::log.error "Claude CLI is present but fails to run ✗"
        bashio::log.info "Output of '${claude_path} --version':"
        timeout 10 "$claude_path" --version 2>&1 | head -5 || true
        return 1
    fi
}

check_network_connectivity() {
    bashio::log.info "=== Network Connectivity Check ==="

    if host registry.npmjs.org >/dev/null 2>&1 || nslookup registry.npmjs.org >/dev/null 2>&1; then
        bashio::log.info "DNS resolution working ✓"
    else
        bashio::log.error "DNS resolution failing - check network configuration"
        bashio::log.info "Try setting custom DNS servers (e.g., 8.8.8.8, 1.1.1.1)"
    fi

    if curl -s --head --connect-timeout 10 --max-time 15 https://registry.npmjs.org >/dev/null; then
        bashio::log.info "Can reach npm registry ✓"
    else
        bashio::log.warning "Cannot reach npm registry - this may affect Claude CLI installation"
        bashio::log.info "This could be due to:"
        bashio::log.info "  - Network proxy/firewall blocking access"
        bashio::log.info "  - DNS resolution issues"
        bashio::log.info "  - Slow network connection (try increasing timeout)"
    fi

    if curl -s --head --connect-timeout 10 --max-time 15 https://api.anthropic.com >/dev/null; then
        bashio::log.info "Can reach Anthropic API ✓"
    else
        bashio::log.warning "Cannot reach Anthropic API - this may affect Claude functionality"
    fi
}

run_diagnostics() {
    bashio::log.info "========================================="
    bashio::log.info "Claude Terminal Add-on Health Check"
    bashio::log.info "========================================="

    local errors=0

    # Not ((errors++)): it returns 1 when errors was 0, which ends the script.
    check_system_resources || errors=$((errors + 1))
    check_cpu_capabilities || errors=$((errors + 1))
    check_directory_permissions || errors=$((errors + 1))
    check_node_installation || errors=$((errors + 1))
    check_claude_cli || errors=$((errors + 1))
    check_network_connectivity || errors=$((errors + 1))

    bashio::log.info "========================================="

    if [ "$errors" -eq 0 ]; then
        bashio::log.info "✅ All checks passed successfully!"
    else
        bashio::log.error "❌ $errors check(s) failed"
        bashio::log.info "Please review the errors above"

        if [ -f /proc/cpuinfo ] && grep -q "QEMU Virtual CPU" /proc/cpuinfo; then
            bashio::log.info ""
            bashio::log.info "=== Virtual Environment Detected (Possibly Proxmox) ==="
            bashio::log.info "If running in Proxmox, ensure:"
            bashio::log.info "  • VM CPU type is 'host' — the default kvm64/qemu64 types hide"
            bashio::log.info "    AVX, which Claude Code requires (see CPU Capability Check above);"
            bashio::log.info "    apply with a full VM shutdown + start, not a reboot"
            bashio::log.info "  • VM has sufficient resources (2GB+ RAM)"
            bashio::log.info "  • Network device uses VirtIO (recommended)"
            bashio::log.info "  • Firewall rules allow container registry access"
            bashio::log.info "  • DNS is properly configured in the VM"
        fi
    fi

    return $errors
}

if [ "${BASH_SOURCE[0]}" = "${0}" ]; then
    run_diagnostics
fi
