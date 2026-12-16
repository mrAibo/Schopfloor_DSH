# Install check — 2026-12-16

DSH 0.2.2-rc.1, Node on Windows 11. Nothing here was invented; unverified items are listed at the end.

## 1. Test profile `guardian-test`

- `dsh plugin --profile guardian-test add C:/Users/crown/Downloads/Projects/Schopfloor_DSH` → profile initialized, `dsh-requirement-guardian link:...` added. Other profiles untouched.
- The new profile's bundles were `@deepseek-ai/dsh-base` + the plugin. With that, `dsh --profile guardian-test` warns `guardian ... pending (waiting for service: webServer)`: the plugin needs the web UI. In the test profile only, I replaced the base bundle with `@deepseek-ai/dsh-web-app` (documented in README).
- `dsh --profile guardian-test --dump-config` shows both entries from `cordis.patch.yml` (`guardian` and `guardian-skill-filesystem` with `bundledSkillDir` resolved to the package's `skills/`).
- Booting `dsh --profile guardian-test --no-open --port 0` fails: `startup failed: 1 required plugin did not activate` — `connection (required)` waits for service `credentials` (DeepSeek account sign-in), and everything behind it (`tools`, `subagents`, `workingDirectory`, which `guardian` needs) stays pending. With `@deepseek-ai/dsh-headless` instead, startup fails too (`headless-runner` needs `agents`, `sessions`, `agentDefaultModel`).
- I did not sign in or add credentials, so the plugin never activated inside DSH.

## 2. `npm pack` and install in an empty project

- `npm pack` → `dsh-requirement-guardian-0.1.0.tgz`: `client.js`, `cordis.patch.yml`, `icon.svg`, `package.json`, `lib/*.js` (no `*.test.js`, no `src/`), `skills/requirement-guardian/SKILL.md`, `docs/`, `README.md`, `CHANGELOG.md`, `LICENSE`. The exact file list is checked by `npm pack --dry-run` (also run in CI); it changes with the package, so no fixed count is kept here.
- In an empty temp project outside the repo: `npm install <tgz>` → ok, 0 vulnerabilities. `import('dsh-requirement-guardian')` → exports `apply`, `inject`, `name`.
- Not done: `npm install dsh-requirement-guardian` from the registry (not published).

## 3. Not verified

- The seven tools visible to a running agent; the "Guardian" tab in the right sidebar in a browser; the Skill listed for the agent; `guardian_init` writing `.dsh/guardian-state.json` in a live session; state seen again by `guardian_status` after a DSH restart. All need a booted DSH, which needs a DeepSeek account login. Covered only by the unit tests (`npm run check`: all tests pass; current count is in its output), which use fakes instead of DSH.
- A real model run of task subagents and blind acceptance.
- `dsh plugin add` of the `.tgz` itself (only the link install was run).
- The catalog entry's field names against the real `awesome-dsh-plugin` schema (not read; no network step was made).
- The CI workflow was not run (no push).
- Mounting the `guardian-auditor` preset in a booted DSH, and the rights guard blocking tools in a live auditor agent (checked against DSH 0.2.2-rc.1 sources and covered by mock unit tests only).
