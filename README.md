[![CI](https://github.com/mrAibo/Schopfloor_DSH/actions/workflows/ci.yml/badge.svg)](https://github.com/mrAibo/Schopfloor_DSH/actions/workflows/ci.yml)

# Schopfloor

Schopfloor is a DeepSeek Harness (DSH) plugin that keeps every requirement from getting lost: a numbered manifest, tasks run in isolated subagents, blind acceptance and a compact sidebar tab.

## What it does

- Stores the user's requirements as a numbered manifest (`R01`, `R02`, ...) in `.dsh/guardian-state.json` in the project root. The file survives restarts.
- Runs each task in a fresh subagent whose prompt contains only the task description and the requirements it covers.
- Blind acceptance: a fresh subagent in the restricted `schopfloor-auditor` preset gets only the original requirements text and the project path in its prompt, and reports mismatches.
- Only `guardian_update_requirement` changes a requirement's status. Finished tasks and acceptance reports never do. Cancelling a requirement asks the user to confirm.
- State writes take a per-project inter-process lock and compare the manifest `revision` before saving; a concurrent writer gets `REVISION_CONFLICT` instead of silently overwriting newer state.
- A "Schopfloor" tab in the right sidebar shows progress, requirements with notes, every task (including failed and interrupted) and the last acceptance report (en / zh / ru).
- Ships the Skill `schopfloor`, which tells the agent how to use the tools.

## Installation

The plugin needs a profile with the web UI (it uses the `webServer` service). Requires DSH >= 0.2.2-rc.1 and Node ^22.19 or >=24; older DSH versions cannot install or enable the plugin (its manifest declares `engines.dsh >= 0.2.2-rc.1`, and the `schopfloor-auditor` preset and `agentOptions` support require that version).

From npm (after it is published):

```bash
dsh plugin --profile web add dsh-schopfloor
dsh --profile web
```

Manually, from a local checkout:

```bash
git clone https://github.com/mrAibo/Schopfloor_DSH
cd Schopfloor_DSH
npm install
npm run build
dsh plugin --profile web add /absolute/path/to/Schopfloor_DSH
```

Use a throw-away profile name instead of `web` to try it without touching your own profile. `dsh plugin` writes the package into the profile and adds the plugin to the profile's bundles; a profile created that way starts with the base bundle only, so add `@deepseek-ai/dsh-web-app` to `dsh.profile.bundles` in its `package.json` if you need the web UI there. In DSH Desktop the profile is `desktop`; profile changes apply after restarting DSH Desktop. See `docs/install-check.md` for what was and was not verified.

The npm package is `dsh-schopfloor`, the sidebar tab is **Schopfloor**, and the bundled Skill is `schopfloor`. The `guardian_*` tool names and the `.dsh/guardian-state.json` file name are intentionally kept for compatibility with existing sessions and instructions.

## Usage

Describe your requirements to the agent. The Skill makes it call the tools below; you can also ask for them by name.

| Tool | Arguments | Example |
|---|---|---|
| `guardian_init` | `text`, `replace?` | `guardian_init({ text: "1. Login page\n2. Export to CSV" })` creates R01, R02. An existing manifest is refused unless `replace: true` (it is archived to `.dsh/guardian-archive/`). |
| `guardian_add_requirement` | `text` | `guardian_add_requirement({ text: "Dark theme" })` appends R03. |
| `guardian_status` | none | Shows progress, every requirement with its status and active tasks. |
| `guardian_add_task` | `title`, `description`, `requirementIds[]` | `guardian_add_task({ title: "Login", description: "Build the login page in src/login", requirementIds: ["R01"] })` starts an isolated subagent. |
| `guardian_update_requirement` | `id`, `status`, `note?` | `guardian_update_requirement({ id: "R01", status: "done" })`. Statuses: `open`, `in-progress`, `done`, `cancelled`. |
| `guardian_blind_accept` | none | A fresh read-only subagent compares the project against the original text and returns a report. Changes no statuses. |
| `guardian_resume` | none | Reloads the manifest from disk after a crash; `running` tasks whose subagents are still alive in this process stay running, other `running` tasks are marked `interrupted`. |

Tab: open the right sidebar and pick "Schopfloor". It subscribes to `/guardian/api/events` (server-sent events), receives a fresh snapshot after every state change, and automatically reconnects when the stream drops. The tab is bound to the current DSH session (`sessionId` from the slot) and asks for that session's project. The server resolves the project's working directory through DSH: `agents.get(sessionId)` + `workingDirectory.get(agent.session)` for a live agent, and `workspaceFiles.scopeOf(sessionId)` for a stored session. So after a DSH restart the tab finds the project without any `guardian_*` call. If DSH cannot resolve the session, the plugin falls back to the session→project mapping learned when a `guardian_*` tool ran in that session; an explicit session never falls back to another project's manifest.

Skill: `schopfloor` is loaded through `@deepseek-ai/dsh-skill-filesystem` (see `cordis.patch.yml`) and appears in the agent's skill list. While the stock `skill-filesystem` line is still active, DSH may log repeated warnings about shadowed Skills; they are harmless.

### Auditor permissions

Blind acceptance runs under the `schopfloor-auditor` agent preset declared in `cordis.patch.yml`. Its tool surface is limited to `read`, `glob` and `grep`; a fail-closed tool guard (`src/auditor.ts`, loaded as `dsh-schopfloor/auditor`) also keeps every path inside the project root, makes `.dsh/` off limits, rejects home-relative `~` paths and disables the tools if the project root cannot be determined. The guard only restricts an agent whose live preset (or, as a fallback, recorded session preset) is `schopfloor-auditor`; other agents keep their tools. The prompt telling the auditor not to modify files is a redundant instruction, not the boundary. If DSH cannot mount the preset, acceptance fails instead of falling back to the parent agent's tools.

### Selecting models per role

Task subagents and the acceptance auditor use the DSH default model unless you configure a route for them in the plugin config. The options are passed to DSH as `agentOptions` when the subagent starts; `provider` and `model` select the route, and `reasoningEffort` and `maxTokens` are optional. For example, in the profile's `cordis.patch.yml`:

```yaml
- id: schopfloor
  name: dsh-schopfloor
  config:
    models:
      task:
        provider: our-free-model
        model: mimo-v2.6-flash-free
      auditor:
        provider: our-free-model
        model: deepseek-v4.1-flash-free
```

Unknown roles, unknown fields and empty values are rejected when the plugin activates. The chosen route is written to the DSH log for each subagent start. If no route is configured for a role, DSH chooses its default; if the provider does not support a requested option, the subagent start fails with the provider's error.

## MVP limitations

- Tasks run one at a time per call; no parallel waves yet.
- No automatic gates; the only check is that a task references existing requirements (`src/gates.ts` is the seam for more).
- One manifest per project root (the nearest ancestor with `.git`, else the working directory).
- The tab is read-only: statuses change through the agent, not the UI.
- The tab needs DSH to resolve the session's directory (or a prior `guardian_*` call in that session); otherwise it shows "No manifest yet" for that session.
- The read-only HTTP API (`/guardian/api/state`, `/guardian/api/events`) has no separate authentication and relies on the DSH web server's local trust boundary; it also ignores non-`GET` requests.
- Live-checked in a headless DSH 0.2.2-rc.1 profile (see `docs/install-check.md`): `guardian_init`, `guardian_blind_accept`, the `schopfloor-auditor` preset and its guard were exercised with a real model, and the auditor's `write`, `pwsh` and `guardian_update_requirement` calls were rejected by the guard. Task subagents were started with a separate task route and the auditor with its own route, proving distinct per-role `agentOptions`. The task run hit an external provider quota after writing its file. The sidebar tab was checked live in DSH Desktop 0.2.3-alpha.4: before the rename (as Guardian) it opened from the right sidebar, showed the empty state, and updated over SSE after `guardian_init` and `guardian_update_requirement`; after the rename, `dsh-schopfloor` 0.1.0 was installed into the desktop profile and, after a DSH Desktop restart, the **Schopfloor** tab opened from the right sidebar with the empty state. The cancel dialog, end-to-end Skill invocation, SSE updates in the renamed tab, and `dsh plugin add` of the `.tgz` remain covered by unit tests and mocks only.

## Publishing

For the maintainer. Order matters:

1. GitHub: push to `mrAibo/Schopfloor_DSH` and add the topic `dsh-plugin` (catalogs may pick it up automatically).
2. npm: `npm login`, then `npm publish --access public` (`prepublishOnly` builds).
3. Catalog: open a PR to `awesome-dsh-plugin` (see below).

### Публикация (по-русски)

Для мейнтейнера. Порядок важен:

1. GitHub: запушить в `mrAibo/Schopfloor_DSH` и добавить topic `dsh-plugin` (каталоги могут подхватить его автоматически).
2. npm: `npm login`, затем `npm publish --access public` (`prepublishOnly` соберёт код).
3. Каталог: открыть PR в `awesome-dsh-plugin` (шаги ниже).

## Catalog listing (Участие в каталогах)

To get into `awesome-dsh-plugin/awesome-dsh-plugin`:

1. Fork `awesome-dsh-plugin/awesome-dsh-plugin` on GitHub.
2. Copy `awesome-dsh-plugin-entry.yml` from this repository to `data/plugins/mrAibo__Schopfloor_DSH.yml` in the fork (check the field names against the catalog's contributing guide).
3. Commit and open a pull request to the upstream repository.

## References

Read for patterns, no code copied:

- `dsh-orchestrate` (npm 0.3.0): orchestration patterns.
- `dsh-sidebar-suite` (github.com/YONAN1269/dsh-sidebar-suite): sidebar UI.
- `881047/dsh-Schopfloor`: not found on GitHub on 2026-12-16. The Skill approach follows the methodology at github.com/mrAibo/Shopfloor.

## License

MIT, Aleksej Voronin, 2026.
