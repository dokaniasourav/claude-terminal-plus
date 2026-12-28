# Changelog

## 0.1.1

- Fix Claude Code never installing its self-updating copy, which left it on the version built into the app
- Rename "Let Claude act without asking" to "Skip permission checks", since it is not auto mode
- Fix a new tab sometimes staying out of view when many tabs are open
- Stop two deprecation warnings in the log

## 0.1.0

First version, based on Claude Terminal 2.7.0 (see CHANGELOG-upstream.md).

- Tabs for several Claude conversations and shells, with a status for each
- Tabs and conversations return after a restart
- Upload, drop or paste files
- Phone notifications and a key bar for phones
- New options `ha_mcp_url` and `notify_service`
- Names and descriptions for every option on the settings page
