## Learnings

- Build: `npm run build` fails for the agent user (EACCES at node_modules/.cache/eslint); lint passes on its own. To build, temporarily add `lintOnSave: false` to vue.config.js, then `git checkout vue.config.js`.
- Screenshots: the shots helper refuses this project (no `preview_start` recipe). Use a playwright-core script from the agentboard checkout's node_modules (Pi `/opt/agentboard`, PC `~/src/agentboard`) with a headless shell: on the Pi `executablePath: '/usr/bin/chromium-headless-shell'`, on the PC Playwright's headless shell from `~/.cache/ms-playwright`. Don't install a browser.
