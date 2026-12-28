# Claude Terminal Plus for Home Assistant

[Claude Code](https://code.claude.com/docs) inside Home Assistant, with tabs.

![Claude Terminal Plus with several tabs open](images/desktop.png)

## Features

- **Tabs:** run several Claude conversations and shells at once. Rename them,
  reorder them, or start Claude in any folder.
- **Status at a glance:** see which tab is working, needs your input, or has finished.
- **Survives restarts:** tabs come back and Claude resumes each conversation.
- **Files and images:** upload, drop or paste them into a conversation.
- **Phone friendly:** a key bar with Esc, Tab, Ctrl+C and arrows, plus optional
  notifications when Claude needs you.
- **Home Assistant tools:** starts [ha-mcp](https://github.com/homeassistant-ai/ha-mcp)
  for Claude, or uses the ha-mcp server you already run.

## Install

You need Home Assistant OS on a 64-bit ARM or x86 machine, and a Claude account.

1. In Home Assistant, go to **Settings > Apps > App store**.
2. Open the menu, choose **Repositories**, and add:
   ```
   https://github.com/dokaniasourav/claude-terminal-plus
   ```
3. Install **Claude Terminal Plus**. It is built on your machine, which can take
   several minutes on a Raspberry Pi.
4. Start it, turn on **Show in sidebar**, and sign in to Claude.

It installs alongside the original Claude Terminal and does not change it.
Options, shortcuts and troubleshooting are in the
[documentation](claude_terminal_plus/DOCS.md).

## Security

**Read this before installing.**

- The app is a root shell with write access to your Home Assistant configuration.
- **Any signed-in Home Assistant user can reach it, not only administrators.**
  The sidebar entry is hidden from other users, but that does not block access.
- Leave port 7681 unpublished. A published port has no login at all.

More detail is in the [security notes](claude_terminal_plus/DOCS.md#security-notes).

## Development

You need Node.js 24, [uv](https://docs.astral.sh/uv/) and Docker.

```sh
npm ci
npx playwright install
npm run check
```

`npm run check` runs every static check, the unit tests, and the browser tests in Chromium,
Firefox and WebKit. The browser tests build the app and run it behind a stand-in Home Assistant.

The interface is written in TypeScript in `web/src`. `npm run build` writes the JavaScript that
the app ships, so installing it needs no build tools.

## Credits

Based on [Claude Terminal](https://github.com/heytcass/home-assistant-addons)
2.7.0 by heytcass, under the [MIT license](LICENSE). Claude Code itself is
subject to Anthropic's terms. Unofficial; not affiliated with Anthropic or
Home Assistant.
