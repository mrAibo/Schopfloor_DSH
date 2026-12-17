# Changelog

## Unreleased

- Renamed the user-facing package and product to **Schopfloor** (`dsh-schopfloor`), the sidebar tab to **Schopfloor**, and the bundled Skill to `schopfloor` (was `requirement-guardian`). The `guardian_*` tool names and `.dsh/guardian-state.json` stay unchanged for compatibility.
- Added regression coverage for project root detection: without any `.git` in the project or its parents, the manifest root is the session's working directory and `.dsh/guardian-state.json` is created there.
- State writes take a per-project inter-process lock (`.dsh/guardian-state.lock`) and compare-and-swap the manifest `revision` before saving; a stale lock is reclaimed only through a short-lived sidecar, so concurrent writers cannot both enter. Conflicting saves fail with `REVISION_CONFLICT`.
- Loading `.dsh/guardian-state.json` now validates the full schema (version, revision, IDs, references, statuses, dates and size limits). Task, note, text and acceptance fields are validated with separate error codes; gates reject duplicate requirement IDs and tasks that reference closed requirements.
- `guardian_resume` distinguishes tasks still running in the current process from orphaned `running` tasks and marks only the latter `interrupted`; the tool returns both lists.
- The six-sentence parser keeps text before the first numbered marker, handles quoted/fenced briefs, abbreviations and decimals; task subagents no longer fail to bind when the manifest is replaced.
- The Schopfloor tab now updates over server-sent events (`/guardian/api/events`), uses DSH theme tokens, shows requirement notes, task errors/summaries and the acceptance report, and automatically reconnects when the stream drops. Unused `locale/*.json` files were removed.
- CI additionally smoke-tests the packed tarball by installing it in a clean directory and importing both package entry points.
- Blind acceptance now runs under the shipped `schopfloor-auditor` agent preset. A fail-closed tool guard (`src/auditor.ts`, exported as `dsh-schopfloor/auditor`) allows only `read`, `glob` and `grep`, confines paths to the project root, excludes `.dsh/`, rejects home-relative `~` paths and disables the tools when the project root cannot be determined. The auditor prompt no longer pretends to be the permission boundary; if DSH cannot mount the preset, acceptance fails instead of falling back to the parent agent's tools. Requires DSH >= 0.2.2-rc.1.
- The auditor guard now applies only to the agent whose live preset (or, as a fallback, recorded session preset) is `schopfloor-auditor`; other agents keep their tools. Added per-role subagent model selection through plugin config `models.task` and `models.auditor` (passed to DSH as `agentOptions`, with the chosen route logged); invalid configuration is rejected on activation. README documents the DSH version requirement.
- Live verification on DSH 0.2.2-rc.1 (headless) and DSH Desktop 0.2.3-alpha.4: the `schopfloor-auditor` preset mounted, `guardian_init` and `guardian_blind_accept` ran with a real model, the auditor's `write` and `guardian_update_requirement` calls were rejected by the guard, and distinct per-role `agentOptions` were passed to task and auditor subagents. The sidebar tab was checked live in the desktop GUI as Guardian before the rename and updated over SSE; after the rename, `dsh-schopfloor` 0.1.0 was installed into the desktop profile (after disabling the incompatible `dsh-mobile-plugin`) and, after a DSH Desktop restart, the **Schopfloor** tab opened with the empty state. The cancel dialog, end-to-end Skill invocation, SSE updates in the renamed tab and `dsh plugin add` of the `.tgz` remain covered by unit tests and mocks only.
- `guardian_add_task` creates the task and moves its open requirements to `in-progress` atomically. If `runner.run` fails to start the subagent, the task is marked `failed` and the requirements it promoted are returned to `open`.
- Task completion is bound to the task's `createdAt` and writes `childId` together with the final status, so a transient failure to persist the link after starting a subagent no longer leaves a finished task `running`. Subagent requests now receive the project root as `cwd`.
- Clearing a requirement note with `note: ""` removes it; cancelling a requirement and blind acceptance both reject writes when the manifest was replaced during the dialog/audit. `guardian_add_task` rejects blank titles and descriptions, and an empty successful acceptance report is stored with a fallback text.
- The state endpoint treats a throwing `workspaceFiles.scopeOf` lookup (for example, an unknown session) as an unresolved session and returns an empty state instead of HTTP 500.
- The "Schopfloor" tab is now bound to the current DSH session (`sessionId` from the slot's standard props). The server resolves the session's project through DSH: a live agent via `agents.get(sessionId)` + `workingDirectory.get(agent.session)`, and a stored session via `workspaceFiles.scopeOf(sessionId)`. If DSH cannot resolve it, the plugin uses the session→project mapping learned when a `guardian_*` tool runs. An explicit session with no known project shows "No manifest yet" instead of another project's manifest; the no-session request keeps the old last-project fallback.
- Cancelling a requirement validates it without writing state before the confirmation dialog; an unknown requirement or a missing manifest returns an error cleanly.
- `guardian_add_task` racing `guardian_init` with `replace` no longer leaves an unhandled subagent result or a misleading `UNKNOWN_TASK`: the started subagent's result is consumed and ignored, and the replacement message says so.
- Windows: saving `.dsh/guardian-state.json` retries the atomic rename on `EPERM` / `EACCES` / `EBUSY`.
- Packaging and CI: `docs/` is included in the npm package, `npm run check` also checks `client.js` syntax (`npm run check:client`), CI verifies package contents with `npm pack --dry-run`, and README / AGENTS.md / install-check were updated.

## 0.1.0 — 2026-12-16

First release.

- Numbered requirements manifest (`R01`, `R02`, ...) stored in `.dsh/guardian-state.json` inside the project; survives restarts.
- Seven agent tools: `guardian_init`, `guardian_add_requirement`, `guardian_status`, `guardian_add_task`, `guardian_update_requirement`, `guardian_blind_accept`, `guardian_resume`.
- Tasks run in isolated subagents that see only their description and the requirements they cover.
- Blind acceptance: a fresh subagent gets only the original requirements text and the project path.
- Only `guardian_update_requirement` changes requirement status; cancelling asks the user to confirm.
- "Schopfloor" tab in the right sidebar (en / zh / ru) with progress, requirements and tasks.
- Bundled Skill `schopfloor`.
