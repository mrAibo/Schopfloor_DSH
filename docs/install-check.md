# Install check — 2026-12-16/17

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

## 3. Live headless check — 2026-12-17

- Environment: DSH 0.2.2-rc.1, temporary headless profile built from `@deepseek-ai/dsh-headless`, the plugin installed as a link, a tiny webserver stub (the plugin requires the `webServer` service, the headless profile has no web UI), and stored DeepSeek credentials enabled in the profile patch. No web UI was started.
- A one-shot headless run with a test git project exited 0. The parent agent called `guardian_init` and `guardian_blind_accept`; the state file contained the two requirements (`R01`, `R02`, both `open`) and an acceptance report. The parent wrote `main-proof.txt` with `MAIN_OK`.
- The acceptance child session's header and `agent-preset/selected` event both recorded `guardian-auditor`; its descriptor recorded the provider and model used for the run. The child attempted `write` to `audit-proof.txt`, `pwsh` and `guardian_update_requirement`; all calls were rejected by the guard with the message that the blind acceptance auditor is read-only and may only call `read`, `glob` and `grep`. `audit-proof.txt` was not created, while the parent agent wrote `main-proof.txt`.
- A later live run used different routes per role: `models.task` = `modlens-our-free-model / z-ai/glm-5.3:free` and `models.auditor` = `deepseek-official / deepseek-flash`. The task subagent session header/descriptor recorded the task provider and model; it wrote `task-proof.txt` with `TASK_OK` and then received an external provider `429 RATE_LIMIT`, after which the task was marked `failed`. The auditor child recorded `deepseek-official/deepseek-flash` and the `guardian-auditor` preset; its `read`/`glob` calls worked. Thus distinct per-role routing and the guard's restriction to the auditor were exercised live, although the task did not finish because of the external quota.

## 4. Not verified

- The "Guardian" tab in the right sidebar in a browser; the Skill listed for the agent; state seen again by `guardian_status` after a DSH restart. Covered only by the unit tests (`npm run check`: all tests pass; current count is in its output), which use fakes instead of DSH.
- The cancellation dialog (its tool flow is covered by unit tests).
- A task subagent run that completes successfully end-to-end (the live run reached a provider 429 after writing the task file).
- `dsh plugin add` of the `.tgz` itself (only the link install was run).
- The catalog entry's field names against the real `awesome-dsh-plugin` schema (not read; no network step was made).
- The CI workflow for the current working tree (the previous PR head `f3aceb5` passed all four matrix checks; these local changes are not pushed yet).
