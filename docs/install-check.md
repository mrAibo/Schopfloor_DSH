# Install check — 2026-12-16/18

DSH 0.2.2-rc.1, Node on Windows 11. Nothing here was invented; unverified items are listed at the end.

Naming note (updated 2026-12-26): the plugin was first checked as `dsh-requirement-guardian`; versions 0.1.0–0.3.0 were named `dsh-schopfloor` / **Schopfloor** / Skill `schopfloor`. The current names are `@mraibo/dsh-shopfloor` / **Shopfloor** / Skill `shopfloor`, the preset is `shopfloor-auditor` and the guards are `@mraibo/dsh-shopfloor/auditor` and `@mraibo/dsh-shopfloor/task-tool-guard`. Tool names `guardian_*` and `.dsh/guardian-state.json` are unchanged. The checks below were run while the plugin still had the historical names.

## 1. Test profile `guardian-test`

- `dsh plugin --profile guardian-test add C:/Users/crown/Downloads/Projects/Schopfloor_DSH` → profile initialized, `dsh-schopfloor link:...` added. Other profiles untouched.
- The new profile's bundles were `@deepseek-ai/dsh-base` + the plugin. With that, `dsh --profile guardian-test` warns `guardian ... pending (waiting for service: webServer)`: the plugin needs the web UI. In the test profile only, I replaced the base bundle with `@deepseek-ai/dsh-web-app` (documented in README).
- `dsh --profile guardian-test --dump-config` shows both entries from `cordis.patch.yml` (`schopfloor` and `schopfloor-skill-filesystem` with `bundledSkillDir` resolved to the package's `skills/`).
- Booting `dsh --profile guardian-test --no-open --port 0` fails: `startup failed: 1 required plugin did not activate` — `connection (required)` waits for service `credentials` (DeepSeek account sign-in), and everything behind it (`tools`, `subagents`, `workingDirectory`, which `guardian` needs) stays pending. With `@deepseek-ai/dsh-headless` instead, startup fails too (`headless-runner` needs `agents`, `sessions`, `agentDefaultModel`).
- I did not sign in or add credentials, so the plugin never activated inside DSH.

## 2. `npm pack` and install in an empty project

- `npm pack` → `dsh-schopfloor-0.1.0.tgz`: `client.js`, `cordis.patch.yml`, `icon.svg`, `package.json`, `lib/*.js` (no `*.test.js`, no `src/`), `skills/schopfloor/SKILL.md`, `docs/`, `README.md`, `CHANGELOG.md`, `LICENSE`. The exact file list is checked by `npm pack --dry-run` (also run in CI); it changes with the package, so no fixed count is kept here.
- In an empty temp project outside the repo: `npm install <tgz>` → ok, 0 vulnerabilities. `import('dsh-schopfloor')` → exports `apply`, `inject`, `name`.
- Not done: `npm install dsh-schopfloor` from the registry (not published).

## 3. Live headless check — 2026-12-17

- Environment: DSH 0.2.2-rc.1, temporary headless profile built from `@deepseek-ai/dsh-headless`, the plugin installed as a link, a tiny webserver stub (the plugin requires the `webServer` service, the headless profile has no web UI), and stored DeepSeek credentials enabled in the profile patch. No web UI was started.
- A one-shot headless run with a test git project exited 0. The parent agent called `guardian_init` and `guardian_blind_accept`; the state file contained the two requirements (`R01`, `R02`, both `open`) and an acceptance report. The parent wrote `main-proof.txt` with `MAIN_OK`.
- The acceptance child session's header and `agent-preset/selected` event both recorded `schopfloor-auditor`; its descriptor recorded the provider and model used for the run. The child attempted `write` to `audit-proof.txt`, `pwsh` and `guardian_update_requirement`; all calls were rejected by the guard with the message that the blind acceptance auditor is read-only and may only call `read`, `glob` and `grep`. `audit-proof.txt` was not created, while the parent agent wrote `main-proof.txt`.
- A later live run used different routes per role: `models.task` = `modlens-our-free-model / z-ai/glm-5.3:free` and `models.auditor` = `deepseek-official / deepseek-flash`. The task subagent session header/descriptor recorded the task provider and model; it wrote `task-proof.txt` with `TASK_OK` and then received an external provider `429 RATE_LIMIT`, after which the task was marked `failed`. The auditor child recorded `deepseek-official/deepseek-flash` and the `schopfloor-auditor` preset; its `read`/`glob` calls worked. Thus distinct per-role routing and the guard's restriction to the auditor were exercised live, although the task did not finish because of the external quota.
- In DSH Desktop 0.2.3-alpha.4 on 2026-12-17, before the rename, the plugin was installed into the desktop profile through Plugin Manager (`application=applied`) as `dsh-requirement-guardian`. The Guardian tab opened from the right sidebar with "No manifest yet. Ask the model to call guardian_init.", updated over SSE to "0 of 1 done" after `guardian_init`, and to "1 of 1 done" with the note after `guardian_update_requirement`. The demo state was removed afterwards. After the rename, `dsh-schopfloor` 0.1.0 was installed into the desktop profile through Plugin Manager after disabling the incompatible `dsh-mobile-plugin` and removing the old `dsh-requirement-guardian`; Plugin Manager returned `restart-required`. After the DSH Desktop restart, the **Schopfloor** tab opened from the right sidebar and showed "No manifest yet. Ask the model to call guardian_init.".

## 3a. Live headless check — 2026-12-18 (current tree)

- Environment: DSH 0.2.2-rc.1 on Windows 11, a fresh profile `schopfloor-live` created with `dsh plugin --profile schopfloor-live add <dsh-schopfloor-0.1.0.tgz>` (`file:` dependency; bundles `@deepseek-ai/dsh-base` + `dsh-schopfloor`), a stub `webServer` service and stored DeepSeek credentials enabled in the profile patch. No web UI was started.
- `dsh plugin add` of the packed `.tgz` succeeded and the plugin activated in that profile.
- A headless one-shot run on a disposable git project executed the full current flow: `guardian_init` created R01/R02; one `guardian_add_tasks` call started two independent tasks in parallel; both task subagents completed successfully and wrote their declared artifacts (`a.txt`, `b.txt`), passing the deterministic evidence gate; one batch `guardian_update_requirement` call marked both requirements done. `guardian_status` showed 2/2 requirements done, T01/T02 done, no active tasks, and attempt-journal entries with `classification: "ok"`, `fallback: false` and `slot: "primary"`.
- The installed DSH Desktop package was synchronized from the working tree, but the running DSH Desktop process was not restarted, so the new server routes and sidebar actions in §4 have not been exercised in the running Desktop app.

## 3b. Live web UI check — 2026-12-24

- Environment: DSH 0.3.0-rc.2 taken from the installed DSH Desktop 0.16.0 and run as a separate web server with a temporary `DSH_HOME`; the running Desktop app was not touched. No real model: first no credentials, then a local stub that accepts the request and never answers.
- `dsh plugin --profile web add <file.tgz>` succeeded. Without sign-in all eight `/guardian/api/*` routes answered `401`.
- In the signed-in tab, **Create list**, **+ Add requirement**, **Confirm done**, **Cancel requirement** and **Continue** worked, a requirement added by a direct API request appeared in the tab by itself, and state and tab came back after a server restart. **Blind acceptance** without credentials reported `MISSING_CREDENTIAL`.
- **Stop review** first left the reviewer's model request open (fixed: the reviewer activation is now disposed). With the fix the stub saw the request closed on stop, twice in a row, and a new review could start.

## 4. Not verified

- The cancellation dialog (its tool flow is covered by unit tests).
- End-to-end invocation of the Skill from the agent's list (**Continue** loads it into the chat, but no model run followed).
- A complete blind acceptance report and task subagents on DSH 0.3.0 with a real model; the current tab inside the DSH Desktop window itself.
- The catalog entry against the upstream submission process was checked against its `contributing.md`, but the entry was not submitted.

## 5. No-git project root check — 2026-12-17

- A temporary project directory with no `.git` in the project or any ancestor was used. The built `findProjectRoot` and the real `guardian_init` tool registration were invoked with `workingDirectory.get` pointing at that project.
- `findProjectRoot` returned the project directory itself. `guardian_init` reported `Manifest created with 1 requirements`, and `.dsh/guardian-state.json` was created inside the project; no `.dsh/guardian-state.json` appeared in its parent. The fallback is also covered by a unit test in `src/store.test.ts`.
