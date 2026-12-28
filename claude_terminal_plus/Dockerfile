ARG BUILD_FROM
FROM ${BUILD_FROM}

RUN apk upgrade --no-cache \
    && apk add --no-cache \
    bash \
    curl \
    git \
    jq \
    nano \
    nginx \
    nodejs \
    npm \
    py3-aiohttp \
    py3-beautifulsoup4 \
    py3-pip \
    py3-requests \
    py3-yaml \
    python3 \
    tmux \
    tree \
    ttyd \
    vim \
    wget \
    yq

RUN pip3 install --no-cache-dir --break-system-packages uv==0.11.28

ENV npm_config_cache=/tmp/npm-cache

# Claude Code refuses --dangerously-skip-permissions as root without this.
ENV IS_SANDBOX=1

SHELL ["/bin/ash", "-o", "pipefail", "-c"]

# The npm package only wraps this binary, and running npm under ARM emulation crashes.
RUN case "$(apk --print-arch)" in \
        x86_64)  claude_pkg="linux-x64-musl" ;; \
        aarch64) claude_pkg="linux-arm64-musl" ;; \
        *) echo "Unsupported architecture: $(apk --print-arch)" >&2; exit 1 ;; \
    esac \
    && claude_version="$(curl -fsSL https://registry.npmjs.org/@anthropic-ai/claude-code/latest | jq -r .version)" \
    && curl -fsSL "https://registry.npmjs.org/@anthropic-ai/claude-code-${claude_pkg}/-/claude-code-${claude_pkg}-${claude_version}.tgz" \
        | tar -xz -C /tmp package/claude \
    && install -m 0755 /tmp/package/claude /usr/local/bin/claude \
    && rm -rf /tmp/package

WORKDIR /config

COPY run.sh /run.sh
COPY scripts/ /opt/scripts/
COPY ui/ /opt/ui/
RUN chmod +x /run.sh /opt/scripts/*.sh \
    && /opt/scripts/build-terminal-page.sh /opt/ttyd/index.html

CMD ["/run.sh"]
