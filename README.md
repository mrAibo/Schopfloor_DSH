[![CI](https://github.com/mrAibo/Schopfloor_DSH/actions/workflows/ci.yml/badge.svg)](https://github.com/mrAibo/Schopfloor_DSH/actions/workflows/ci.yml)

# Schopfloor

Schopfloor is a DeepSeek Harness (DSH) plugin that keeps every requirement from getting lost: a numbered manifest, tasks run in isolated subagents, blind acceptance and a compact sidebar tab.

## What it does

- Stores the user's requirements as a numbered manifest (`R01`, `R02`, ...) in `.dsh/guardian-state.json` in the project root. The file survives restarts.
- Runs each task in a fresh subagent whose prompt contains only the task description and the requirements it covers.
- Blind acceptance: a fresh subagent in the restricted `schopfloor-auditor` preset gets only the original requirements text and the project path in its prompt, and reports mismatches.
- Only `guardian_update_requirement` changes a requirement's status. Finished tasks and acceptance reports never do. Cancelling a requirement asks the user to confirm.
- State writes take a per-project inter-process lock (unique owner token and monotonic fence, explicit opt-in takeover only, never auto-reclaimed by age or PID) and compare the manifest `revision` before saving; a concurrent writer gets `REVISION_CONFLICT` instead of silently overwriting newer state.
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

### State lock

State writes to `.dsh/guardian-state.json` take a per-project inter-process lock at `.dsh/guardian-state.lock`. Each lock record carries a unique owner `token`, a monotonic `fence` (>= 1, persisted in `.dsh/guardian-state.lock.fence`) and the owner PID. A lock is never considered stale and is never removed or taken over automatically just because of its mtime age or PID.

A well-formed foreign lock is respected: a writer waits and eventually fails with `STATE_LOCKED`. Taking over a foreign lock requires the explicit opt-in `takeover: true` option of the internal `withProjectLock` API (off by default). Takeover creates an `O_EXCL` ticket (`.dsh/guardian-state.lock.reclaim`) with `fence = old fence + 1`, checks the observed `token`/`fence` with CAS before and after the atomic rename (a complete temporary file is hard-linked into place), so when two contenders race exactly one wins and the fence increases once. An active, expired or unreadable ticket grants no ownership and blocks takeover with a clear error; an expired ticket must be removed manually after checking that no takeover is active.

A lock whose JSON does not parse or that lacks `token`/`fence` (legacy or damaged format) is never removed or taken over: the operation fails with `STATE_LOCK_UNREADABLE` and manual recovery instructions (verify no Schopfloor writer is active, delete the lock yourself, retry). `release` removes the lock only when the owner token matches; a mismatched token is refused with `STATE_LOCK_TOKEN_MISMATCH` and the foreign lock is left intact. Lock paths are checked for `..` segments, NUL characters and emptiness before any `mkdir`/`open` call. On Windows, write/rename/publish errors `EPERM`, `EBUSY`, `EACCES` and `ETXTBSY` fail closed as `STATE_LOCK_IO`; temporary files are cleaned up and no partial lock is left behind. Takeover errors use `STATE_LOCK_TAKEOVER_BUSY`, `STATE_LOCK_TAKEOVER_EXPIRED`, `STATE_LOCK_TAKEOVER_TICKET` and `STATE_LOCK_TAKEOVER_RACE`; unsafe paths use `STATE_LOCK_INVALID_PATH`.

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

Each role can also declare an ordered `fallbacks` list and an `effortLadder` (reasoning-effort steps from higher to lower, without duplicates):

```yaml
    models:
      task:
        provider: our-free-model
        model: mimo-v2.6-flash-free
        reasoningEffort: high
        maxTokens: 8192
        effortLadder: [high, medium, low]
        fallbacks:
          - model: deepseek-v4.1-flash-free
          - provider: modlens-our-free-model
            model: z-ai/glm-5.3:free
            reasoningEffort: medium
```

`fallbacks` must be a non-empty array of non-empty route objects whose only allowed fields are `provider`, `model`, `reasoningEffort` and `maxTokens`; an omitted field inherits from the role's primary route. `effortLadder` must be a non-empty array of non-empty unique strings. Unknown roles, unknown fields, wrong types, empty strings and empty arrays are rejected when the plugin activates with `CONFIG_INVALID` and the exact configuration path (for example `models.task.fallbacks[0].maxTokens`). Existing configs without the new fields behave exactly as before.

Candidates are tried strictly sequentially, one subagent at a time: the primary route first, then each fallback in order; within a route the base reasoning effort comes first (a fallback's own `reasoningEffort`, otherwise the primary's), followed only by lower ladder steps (`effortLadder` slice from the base; if the base is absent the ladder itself is used; a base missing from the ladder is tried first and then the ladder). Higher steps are never tried. Activation errors are classified before moving on: `quota` (429, rate limit, too many requests, quota) and `transient` (5xx, timeout/`ETIMEDOUT`/`ECONNRESET`, overloaded) go to the next candidate; `effort` (unsupported `reasoningEffort`, including a 400 mentioning effort/reasoning) and `model-unavailable` (`model_not_found`, unknown/unavailable model) go to the next step or candidate; `permanent` (401/403, invalid 400), `unknown` and `cancelled` (aborted signal, `AbortError`, cancellation) stop immediately and return the error. Runtime failures after a successful activation — `result.ok === false` or a rejected result — are classified and returned, but never retried automatically because the run may already have side effects.

The actual route fields (`provider`, `model`, `reasoningEffort`, and `maxTokens` when set) and the fallback reason are recorded in the task `summary` on success and in the task `error` on failure; an exhausted activation lists every attempted route/step and its classification. Logs contain only the route, classification and fallback reason — never error bodies, keys or headers; obvious credential patterns are redacted in stored error text. If no route is configured for a role, DSH chooses its default and the summary/error format is unchanged.

All plugin configuration is validated strictly when the plugin activates: unknown fields at the top level, under `models` or under `http`, as well as wrong value types, are rejected with a `ConfigError` that carries the stable code `CONFIG_INVALID` and the offending configuration path. Policy settings are monotonic relative to safe defaults — an `allowed` list may only be narrowed, a `denied` list may only be expanded and a numeric limit may only be decreased; an attempt to loosen a policy fails activation with the stable code `CONFIG_POLICY_WEAKENING`. Optional settings are absent by default, so an empty config keeps the previous behavior.

### Attempt journal and advisory budgets

Each task and saved blind-acceptance report keeps an optional structured `attempts` journal of the actual activation attempts: role (`task` or `auditor`), the effective `provider`, `model`, `reasoningEffort` and `maxTokens` when known, the ISO time `at`, the error classification (`ok`, `cancelled`, or the R07 classes `quota`, `transient`, `effort`, `model-unavailable`, `permanent`, `unknown`), a boolean `fallback`, and optionally the candidate slot (`primary`, `fallback 1`, …) and a short `fallbackReason`. Failed candidates, the successful candidate and a runtime failure are all recorded; a candidate after the primary is marked `fallback: true`. Even when no route is configured a minimal record (role, time, `fallback: false`, classification or `ok`) is written. Records never contain raw error bodies, headers, tokens or API keys; secrets in provider errors are redacted before they reach the journal, stored error text, logs or status. The journal is system-owned: `guardian_add_task`, `guardian_update_requirement` and other `guardian_*` tools cannot set or change it, and attempts are recorded by the orchestrator when a task starts/succeeds/fails or when acceptance is saved. Manifests saved before this field existed load unchanged and are saved without adding an `attempts` key.

The optional top-level `budget` block is advisory only. `mode` may only be `advisory` (the default when omitted); `hard` and unknown modes are rejected at plugin activation with `CONFIG_INVALID` at `budget.mode` instead of being simulated. `maxRequests` is an integer from `1` to `1000000` and `maxTokens` is an integer from `1` to `1000000000`; unknown fields and invalid values are rejected with `CONFIG_INVALID` and the exact path. Limits never block task or acceptance execution. Since DSH does not expose exact token usage to plugins, the status reports tokens as `unknown` rather than inventing a number; request counts are the number of recorded attempts.

```yaml
- id: schopfloor
  name: dsh-schopfloor
  config:
    budget:
      mode: advisory
      maxRequests: 20
      maxTokens: 200000
```

`guardian_status` keeps its existing summary and adds the sanitized attempt journal and the advisory budget counters/limits, clearly labelled advisory; it never changes requirement statuses (only `guardian_update_requirement` does). An empty config preserves the previous behavior and task/acceptance output when no route is configured.

### Task subagent limits

Optional `limits` settings restrict task subagents. They are validated strictly at activation with `CONFIG_INVALID` and the exact configuration path, and attempts to loosen a policy fail with `CONFIG_POLICY_WEAKENING`. An empty config keeps the previous parsed configuration; the only default is the task depth cap of `1` applied by the runner.

- `limits.maxTaskDepth` — integer depth cap passed as `maxDepth` when a task subagent starts on the flat DSH 0.2.3+ activation path. The root agent is depth `0` and a task child is depth `1`, so the default (and the only accepted value) `1` forbids the task subagent from spawning grandchildren. `0` is rejected as `CONFIG_INVALID`; values above `1` are rejected as `CONFIG_POLICY_WEAKENING` because they would loosen the safe default.
- `limits.taskAgentPreset` — optional non-empty preset id passed as `agentPreset` only when task subagents start. The reserved `schopfloor-auditor` preset is rejected as `CONFIG_INVALID`. Blind acceptance always keeps its own `schopfloor-auditor` preset and guard unchanged.
- `limits.taskTools` — optional `{ allow?: string[], deny?: string[] }`. Tool names are trimmed non-empty strings of letters, digits, `.`, `_`, `:` or `-`, without duplicates; unknown fields, wrong types, empty entries and invalid names are rejected as `CONFIG_INVALID`. The policy is monotonic relative to its base: `allow` can only narrow the base allowed list and `deny` can only expand the base denied list; widening `allow` or dropping a base `deny` entry fails with `CONFIG_POLICY_WEAKENING`. With the default base `allow` is absent (all tools) and `deny` is empty.

DSH 0.2.3-alpha.4 `startActivation` has no `toolFilter` field; this is a DSH limitation, and Schopfloor does not pretend the field exists or simulate it. When `limits.taskTools` is set, the policy is delivered through the supported `agentPreset` parameter instead. `src/orchestrator.ts` resolves the base preset from `limits.taskAgentPreset`, or from the parent's live `agentPresets.composedPreset(ctx)` when no explicit preset is configured. It reads that base definition from `agentPresets.definitions`, clones its `plugins` array without mutating the original (replacing any earlier `schopfloor-task-tool-guard` row), and appends the guard row `{ id: 'schopfloor-task-tool-guard', name: 'dsh-schopfloor/task-tool-guard', config: { allow?, deny? } }`. The dynamic preset id is deterministic (`schopfloor-task-<sha256(basePresetId + canonical policy).slice(0,16)>`), registered once per runner through `agentPresets.register`, and reused on later launches (or when the registry already has that id). The exported `dsh-schopfloor/task-tool-guard` plugin (`src/task-guard.ts`) registers a real `tools.guard` inside that dynamic preset, so every task launched with it is restricted to the configured allow/deny policy; if DSH has no `tools.guard`, guard activation fails instead of running unrestricted.

`src/index.ts` keeps the real root-level `tools.guard` predicate (`checkTaskTool`) as defense in depth. It tracks only active task `childId`s from successful activation until the result settles (`exec.agent.session.id` matches the activation `childId`) and applies the same allow/deny policy; parent agents, other agents and the auditor's own preset/guard are untouched. Without `limits.taskTools` no dynamic preset or guard row is created and the previous behavior is unchanged. If `limits.taskTools` is configured but DSH has no `agentPresets` service, no resolvable base preset (`composedPreset`/`taskAgentPreset`), no base definition with a `plugins` array, no `register`, or registration fails, the task launch fails closed with a clear error before `startActivation`; the task never runs without the requested policy.

DSH 0.2.2-rc.1 uses the legacy nested activation request, which has no confirmed `maxDepth` field, so `maxDepth` is omitted there and the depth cap is not enforced on that legacy path; `agentPreset` is still passed for tasks in the nested request. Legacy DSH without the `agentPresets` service cannot enforce `limits.taskTools`: configuring it there fails task launch closed. No parallel fallback activations are started for a task: candidates are tried strictly one at a time.

```yaml
- id: schopfloor
  name: dsh-schopfloor
  config:
    limits:
      maxTaskDepth: 1
      taskAgentPreset: task-worker
      taskTools:
        allow: [read, glob, grep, edit, write]
        deny: [pwsh]
```

### HTTP request trust and SSE limits

Both read-only HTTP routes (`/guardian/api/state` and `/guardian/api/events`) check the request before resolving the session or reading the manifest. The `Host` header is required and must be a valid `host[:port]` authority whose hostname is loopback (`localhost`, `127.0.0.0/8`, `[::1]`) or is explicitly allowlisted in `http.trustedHosts`. Requests with `Sec-Fetch-Site: cross-site`, or with an `Origin` header whose host/authority (including port) does not exactly match `Host`, are rejected with `403`. The check is applied inside each route handler, so an exact route match cannot bypass it.

`http.trustedHosts` is an optional list of authorities (`host[:port]`) for reverse-proxy or LAN setups; entries must not include a scheme, path, userinfo or spaces. An entry without a port matches that host on any port, while an entry with a port matches only that port. By default only loopback hosts are accepted. Entries are validated when the plugin activates:

```yaml
- id: schopfloor
  name: dsh-schopfloor
  config:
    http:
      trustedHosts:
        - schopfloor.example:8443
        - 192.168.1.20
```

The SSE stream is limited to 8 concurrent connections per DSH session by default (connections without a session share one bucket); further connections receive `429` with a JSON error (`too-many-connections`) without opening the stream. The limit can be lowered with the optional monotonic `http.maxConnectionsPerSession` setting — an integer from `1` to `8`; values above `8` are rejected as `CONFIG_POLICY_WEAKENING` and non-integers or values below `1` as `CONFIG_INVALID`:

```yaml
- id: schopfloor
  name: dsh-schopfloor
  config:
    http:
      maxConnectionsPerSession: 4
```

Slots are released on `close`, `aborted` and `error`, and timers/subscriptions are cleaned up. The 15-second heartbeat is kept. If `res.write` signals backpressure, the handler waits for `drain` and keeps at most the latest pending snapshot instead of queueing frames; the stream stops writing when the response is destroyed or already ended.

## MVP limitations

- Tasks run one at a time per call; no parallel waves yet.
- Deferred candidate — bounded task dependencies (DAG): tasks are independent today and no `blockedBy`/dependency field or graph validation exists. If dependencies are ever added (following the ideas of `domain/dag.js` from `dsh-swarm-orchestrator`, implemented independently — no AGPL-3.0-only code or tests copied), the graph must be validated before any task starts with hard limits: maximum task and edge counts, id length and format, and rejection of duplicate ids and unknown references; cycles must be discovered iteratively and a cyclic graph rejected; and a task must not start until all of its blockers have completed.
- On the legacy DSH 0.2.2-rc.1 nested activation path, `limits.maxTaskDepth` is omitted because that request has no confirmed `maxDepth` field and depth is not enforced there; `limits.taskAgentPreset` still applies, and `limits.taskTools` requires the DSH 0.2.3+ `agentPresets` service (otherwise task launch fails closed).
- No automatic gates; the only check is that a task references existing requirements (`src/gates.ts` is the seam for more).
- One manifest per project root (the nearest ancestor with `.git`, else the working directory).
- The tab is read-only: statuses change through the agent, not the UI.
- The tab needs DSH to resolve the session's directory (or a prior `guardian_*` call in that session); otherwise it shows "No manifest yet" for that session.
- The read-only HTTP API (`/guardian/api/state`, `/guardian/api/events`) has no separate authentication and relies on the DSH web server's local trust boundary, with the Host/Origin/Sec-Fetch-Site trust check and the per-session SSE connection limit described above; it also ignores non-`GET` requests.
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
