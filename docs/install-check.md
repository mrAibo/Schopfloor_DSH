# Install check — 2026-12-16/17

DSH 0.2.2-rc.1, Node on Windows 11. Nothing here was invented; unverified items are listed at the end.

Naming note (2026-12-17): the plugin was first checked as `dsh-requirement-guardian`; the user-facing names are now `dsh-schopfloor` / **Schopfloor** / Skill `schopfloor`, the preset is `schopfloor-auditor` and the guard is `dsh-schopfloor/auditor`. Tool names `guardian_*` and `.dsh/guardian-state.json` are unchanged. The log below uses the current names except for the DSH Desktop check in §3, which ran before the rename under the old name.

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
- In DSH Desktop 0.2.3-alpha.4 on 2026-12-17, before the rename, the plugin was installed into the desktop profile through Plugin Manager (`application=applied`) as `dsh-requirement-guardian`. The Guardian tab opened from the right sidebar with "No manifest yet. Ask the model to call guardian_init.", updated over SSE to "0 of 1 done" after `guardian_init`, and to "1 of 1 done" with the note after `guardian_update_requirement`. The demo state was removed afterwards. After the rename, installing `dsh-schopfloor` into the desktop profile failed on an existing profile issue (`dsh-mobile-plugin` generation package root is a junction, not a real directory); the old `dsh-requirement-guardian` remains installed and the renamed tab is covered by unit tests only.

## 4. Not verified

- The cancellation dialog (its tool flow is covered by unit tests).
- A task subagent run that completes successfully end-to-end (the live run reached a provider 429 after writing the task file).
- `dsh plugin add` of the `.tgz` itself (only the link install was run; Plugin Manager installation in DSH Desktop and `npm install` in an empty project were run separately).
- End-to-end invocation of the Skill from the agent's list (it was listed after install, not invoked); GUI state after a DSH Desktop restart. Covered by unit tests and mocks otherwise.
- Activating the renamed `dsh-schopfloor` package in the DSH Desktop profile (blocked by the existing `dsh-mobile-plugin` profile state); activating it in a headless profile was not repeated after the rename.
- The catalog entry's field names against the real `awesome-dsh-plugin` schema (not read; no network step was made).
- The CI workflow for the current working tree (the previous PR head `60282aa` passed all four matrix checks; these local rename changes are not pushed yet).

## 5. No-git project root check — 2026-12-17

- A temporary project directory with no `.git` in the project or any ancestor was used. The built `findProjectRoot` and the real `guardian_init` tool registration were invoked with `workingDirectory.get` pointing at that project.
- `findProjectRoot` returned the project directory itself. `guardian_init` reported `Manifest created with 1 requirements`, and `.dsh/guardian-state.json` was created inside the project; no `.dsh/guardian-state.json` appeared in its parent. The fallback is also covered by a unit test in `src/store.test.ts`.
