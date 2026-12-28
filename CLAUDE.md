# Claude Terminal Plus

A Home Assistant app that runs Claude Code in browser tabs.

## Layout

- `claude_terminal_plus/`: the app that Home Assistant builds. `run.sh` starts it, `scripts/server.py` manages the tabs.
- `web/src/`: the interface in TypeScript. `npm run build` writes `ui/app.js` and `scripts/terminal-page.js`; never edit those by hand.
- `tests/unit` (Python), `tests/web` (TypeScript), `tests/e2e` (the built app behind a stand-in Home Assistant).

## Commands

- `npm run check`: everything CI runs, except the Home Assistant app linter. Run it before every push.
- `npx playwright test --project=startup`: only the startup tests.
- `npm run format`: format all files.

## Rules

- Fix a bug by first writing a test that fails because of it.
- Test options at their defaults. If a test turns one off, another test must cover it turned on.
- Never silence a check or widen the expected startup log to make a test pass without finding the cause.
- Use clear names instead of comments. Comment only what the code cannot show.
- The app runs on Alpine: check that shell commands work with BusyBox, not only GNU tools.
- Never log tokens or `ha_mcp_url`.
- `main` is what users install. Change it through a pull request with passing CI.
- For a release, raise `version` in `config.yaml` and describe the change in `CHANGELOG.md`.
