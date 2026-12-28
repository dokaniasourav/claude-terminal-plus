#!/usr/bin/with-contenv bashio

set -e

configure_ha_mcp_server() {
    local enable_ha_mcp
    enable_ha_mcp=$(bashio::config 'enable_ha_mcp' 'true')

    if [ "$enable_ha_mcp" != "true" ]; then
        bashio::log.info "ha-mcp integration is disabled in configuration"
        return 0
    fi

    bashio::log.info "Setting up ha-mcp (Home Assistant MCP Server)..."

    if [ -z "${SUPERVISOR_TOKEN:-}" ]; then
        bashio::log.warning "SUPERVISOR_TOKEN not available - ha-mcp setup skipped"
        return 0
    fi

    if ! command -v uvx &>/dev/null; then
        bashio::log.warning "uvx not found - ha-mcp setup skipped"
        return 0
    fi

    local version
    version=$(bashio::config 'ha_mcp_version' '7.11.0')

    # A Claude that hangs must not block startup, hence the timeouts.
    timeout 30 claude mcp remove --scope user home-assistant 2>/dev/null || true

    local url
    url=$(bashio::config 'ha_mcp_url' '') || url=""
    if [ -n "$url" ] && [ "$url" != "null" ]; then
        if timeout 30 claude mcp add --scope user --transport http home-assistant "$url" >/dev/null 2>&1; then
            bashio::log.info "Using the ha-mcp server from ha_mcp_url"
        else
            bashio::log.warning "Could not configure ha_mcp_url - continuing without MCP integration"
        fi
        return 0
    fi

    # Claude expands ${SUPERVISOR_TOKEN} itself, which keeps the token out of files and backups.
    # shellcheck disable=SC2016
    if timeout 30 claude mcp add --scope user home-assistant \
        --env "HOMEASSISTANT_URL=http://supervisor/core" \
        --env 'HOMEASSISTANT_TOKEN=${SUPERVISOR_TOKEN}' \
        -- uvx --python 3.13 --index-strategy unsafe-best-match "ha-mcp@${version}"; then
        bashio::log.info "ha-mcp ${version} configured for Claude Code"

        (uvx --python 3.13 --index-strategy unsafe-best-match \
            --from "ha-mcp@${version}" python -c "" >/dev/null 2>&1 || true) &
        bashio::log.info "Pre-warming ha-mcp environment in background"
    else
        bashio::log.warning "Failed to configure ha-mcp - continuing without MCP integration"
        bashio::log.warning "You can manually run: claude mcp add home-assistant --env HOMEASSISTANT_URL=http://supervisor/core --env 'HOMEASSISTANT_TOKEN=\${SUPERVISOR_TOKEN}' -- uvx --python 3.13 --index-strategy unsafe-best-match ha-mcp@${version}"
    fi
}

if [[ "${BASH_SOURCE[0]}" == "${0}" ]]; then
    configure_ha_mcp_server
fi
