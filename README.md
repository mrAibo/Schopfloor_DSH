[![CI](https://github.com/mrAibo/Schopfloor_DSH/actions/workflows/ci.yml/badge.svg)](https://github.com/mrAibo/Schopfloor_DSH/actions/workflows/ci.yml)

# Shopfloor

Shopfloor is a DeepSeek Harness (DSH) plugin that keeps every requirement from getting lost: a numbered manifest, tasks run in isolated subagents, blind acceptance and a compact sidebar tab.

## What it does

- Stores the user's requirements as a numbered manifest (`R01`, `R02`, ...) in `.dsh/guardian-state.json` in the project root. The file survives restarts.
- Runs each task in a fresh subagent whose prompt contains only the task description and the requirements it covers, plus optional declared artifacts and acceptance criteria.
- Tasks can declare project-relative `artifacts` and acceptance criteria at creation. A deterministic evidence gate checks every declared artifact on each transition to `done`; blind acceptance rechecks them and records the result in the acceptance report even when the reviewer finds no mismatches.
- Blind acceptance: a fresh subagent in the restricted `shopfloor-auditor` preset gets only the original requirements text and the project path in its prompt, and reports mismatches.
- The agent changes a requirement's status only through `guardian_update_requirement`; the user can also confirm a requirement as done or cancel it explicitly in the sidebar, with an in-tab confirmation. Finished tasks and acceptance reports never change statuses.
- State writes take a per-project inter-process lock (unique owner token and monotonic fence, taken over automatically only when its owner process on the same machine is gone, never by age) and compare the manifest `revision` before saving; a concurrent writer gets `REVISION_CONFLICT` instead of silently overwriting newer state.
- A "Shopfloor" tab in the right sidebar shows progress, requirements with notes, every task (including failed and interrupted) and the last acceptance report (en / zh / ru).
- Ships the Skill `shopfloor`, which tells the agent how to use the tools.

## Requirements

- **DSH >= 0.2.3** (declared in `engines.dsh`; the HTTP routes rely on its route admission; in practice 0.3.0 prereleases and later, because 0.2.3 was published only as alphas, which do not satisfy the range) and **Node ^22.19 or >=24**. On an older DSH, use `dsh-schopfloor@0.2.0`.
- **A profile with the web UI.** The plugin injects the required `webServer` service, so the profile must include `@deepseek-ai/dsh-web-app`. Without the web UI the plugin does not activate and DSH reports it as pending (`waiting for service: webServer`).
- A profile created with `dsh plugin add` starts with the base bundle (`@deepseek-ai/dsh-base`) only. Add `@deepseek-ai/dsh-web-app` to `dsh.profile.bundles` in the profile's `package.json` — either replace `@deepseek-ai/dsh-base` with it or add it alongside. For DSH Desktop the profile is `desktop`; profile changes apply after restarting DSH Desktop.

## Verification status

Verified live (details in [docs/install-check.md](docs/install-check.md)):

- Headless DSH 0.2.2-rc.1: `guardian_init`, `guardian_blind_accept`, the `shopfloor-auditor` preset and its guard (the auditor's `write`, `pwsh` and `guardian_update_requirement` calls were rejected), and routing of `models.task` and `models.auditor` (each child recorded its own provider/model).
- Headless DSH 0.2.2-rc.1 (2026-12-18): a task subagent run that completes successfully end-to-end; `guardian_add_tasks` ran two independent tasks in parallel, both passed the deterministic evidence gate, and one batch `guardian_update_requirement` call marked both requirements done. The attempt journal recorded `classification: "ok"` and `fallback: false`. Installing the packed `.tgz` with `dsh plugin --profile shopfloor-live add` activated the plugin in that profile.
- DSH Desktop 0.2.3-alpha.4: opening the sidebar tab and SSE updates after `guardian_init` and `guardian_update_requirement` (checked before the rename, as Guardian). After the 2026-12-18 restart the renamed **Shopfloor** tab loaded the current manifest (13/13), switched between Compact and Detailed views, expanded the verbatim requirement text, and `guardian_add_tasks` was registered and callable.
- DSH 0.3.0-rc.2 (2026-12-24, the DSH bundled with DSH Desktop 0.16.0, run as a separate web server with a temporary profile and no real model): installing the `.tgz` with `dsh plugin add`; `401` on every route without sign-in; opening the tab; **Create list**, **+ Add requirement**, **Confirm done**, **Cancel requirement**, **Continue** and **Blind acceptance** / **Stop review** (stopping closes the reviewer's model request); live updates; the tab reopening after a server restart.

Not verified live (covered by unit tests and mocks unless noted):

- The cancellation dialog.
- End-to-end invocation of the bundled `shopfloor` Skill from the agent's skill list.
- A complete blind acceptance report and task subagents on DSH 0.3.0 with a real model.
- Clicking **Start Shopfloor** in the empty state (it sends the same message as **Continue**), the chat-header **Shopfloor** quick-open button and its activity dot, and the current tab inside the DSH Desktop window itself (covered by client tests only).

## Installation

See [Requirements](#requirements) for the mandatory web-UI profile and version constraints. Older DSH versions cannot install or enable the plugin (its manifest declares `engines.dsh >= 0.2.3`).

From npm:

```bash
dsh plugin --profile web add @mraibo/dsh-shopfloor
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

Use a throw-away profile name instead of `web` to try it without touching your own profile. `dsh plugin` writes the package into the profile and adds the plugin to the profile's bundles; a profile created that way starts with the `@deepseek-ai/dsh-base` bundle only, so add `@deepseek-ai/dsh-web-app` to `dsh.profile.bundles` in its `package.json` (replace `@deepseek-ai/dsh-base` with it or add it alongside) before starting the profile — the plugin needs the web UI. In DSH Desktop the profile is `desktop`; profile changes apply after restarting DSH Desktop. See [Verification status](#verification-status) and `docs/install-check.md` for what was and was not verified.

The npm package is `@mraibo/dsh-shopfloor`, the sidebar tab is **Shopfloor**, and the bundled Skill is `shopfloor`. The project was renamed from **Schopfloor** in 0.4.0; the old npm package `dsh-schopfloor` stays at 0.3.0. The GitHub repository is still `mrAibo/Schopfloor_DSH` (renaming the repository is a separate step), so clone directories and catalog filenames keep that spelling. The `guardian_*` tool names and the `.dsh/guardian-state.json` file name are intentionally kept for compatibility with existing sessions and instructions.

## Usage

Describe your requirements to the agent. The Skill makes it call the tools below; you can also ask for them by name.

| Tool | Arguments | Example |
|---|---|---|
| `guardian_init` | `text`, `replace?` | `guardian_init({ text: "1. Login page\n2. Export to CSV" })` creates R01, R02. An existing manifest is refused unless `replace: true` (it is archived to `.dsh/guardian-archive/`). |
| `guardian_add_requirement` | `text` | `guardian_add_requirement({ text: "Dark theme" })` appends R03. |
| `guardian_status` | `detail?` (`compact` default or `full`) | Shows progress, every requirement with its status, active tasks, the advisory attempt journal and budget counters. Compact mode trims long texts and summarizes the journal; `guardian_status({ detail: "full" })` prints complete texts, task errors/summaries, the acceptance report and every attempt record. |
| `guardian_add_task` | `title`, `description`, `requirementIds[]`, `artifacts?`, `acceptance?` | `guardian_add_task({ title: "Login", description: "Build the login page in src/login", requirementIds: ["R01"], artifacts: ["src/login.ts"], acceptance: ["Login tests pass"] })` starts an isolated subagent. |
| `guardian_add_tasks` | `tasks[]` (each with the `guardian_add_task` arguments) | `guardian_add_tasks({ tasks: [{ title: "Login", description: "...", requirementIds: ["R01"] }, { title: "CSV export", description: "...", requirementIds: ["R02"] }] })` starts independent tasks in parallel (bounded by `limits.maxConcurrentTasks`, up to 16 per batch) and waits until every one has a result. |
| `guardian_update_requirement` | `id`, `status`, `note?` **or** `updates: [{ id, status, note? }]` | `guardian_update_requirement({ id: "R01", status: "done" })` or one atomic batch: `guardian_update_requirement({ updates: [{ id: "R01", status: "done" }, { id: "R02", status: "done", note: "tests pass" }] })`. Statuses: `open`, `in-progress`, `done`, `cancelled`. |
| `guardian_blind_accept` | none | A fresh read-only subagent compares the project against the original text and returns a report. Changes no statuses. |
| `guardian_resume` | none | Reloads the manifest from disk after a crash; `running` tasks whose subagents are still alive in this process stay running, other `running` tasks are marked `interrupted`. |

Tab: open the right sidebar and pick "Shopfloor". It subscribes to `/guardian/api/events` (server-sent events), receives a fresh snapshot after every state change, and automatically reconnects when the stream drops. The tab is bound to the current DSH session (`sessionId` from the slot) and asks for that session's project. The server resolves the project's working directory through DSH: `agents.get(sessionId)` + `workingDirectory.get(agent.session)` for a live agent, and `workspaceFiles.scopeOf(sessionId)` for a stored session. So after a DSH restart the tab finds the project without any `guardian_*` call. If DSH cannot resolve the session, the plugin falls back to the session→project mapping learned when a `guardian_*` tool ran in that session; an explicit session never falls back to another project's manifest. The tab also offers explicit user actions: parse pasted requirements in the empty state, add a requirement from the header, confirm a requirement as done, cancel a requirement after a second in-tab confirmation, and run or stop **Blind acceptance** from the header for the live session.

Skill: `shopfloor` is loaded through `@deepseek-ai/dsh-skill-filesystem` (see `cordis.patch.yml`) and appears in the agent's skill list. While the stock `skill-filesystem` line is still active, DSH may log repeated warnings about shadowed Skills; they are harmless.

### State lock

State writes to `.dsh/guardian-state.json` take a per-project inter-process lock at `.dsh/guardian-state.lock`. Each lock record carries a unique owner `token`, a monotonic `fence` (>= 1, persisted in `.dsh/guardian-state.lock.fence`) and the owner PID. The record also names the machine and platform. A lock is never considered stale because of its age. It is taken over automatically in one case only: it was written on this machine and platform and its owner process no longer exists, for example after a crash. A lock from another machine (or from WSL versus Windows), or one without that information, is never reclaimed on its own.

A well-formed foreign lock is respected: a writer waits and eventually fails with `STATE_LOCKED`. Taking over any other foreign lock requires the explicit opt-in `takeover: true` option of the internal `withProjectLock` API (off by default). Takeover creates an `O_EXCL` ticket (`.dsh/guardian-state.lock.reclaim`) with `fence = old fence + 1`, checks the observed `token`/`fence` with CAS before and after the atomic rename (a complete temporary file is hard-linked into place), so when two contenders race exactly one wins and the fence increases once. An active, expired or unreadable ticket grants no ownership and blocks takeover with a clear error; an expired ticket must be removed manually after checking that no takeover is active.

A lock whose JSON does not parse or that lacks `token`/`fence` (legacy or damaged format) is never removed or taken over: the operation fails with `STATE_LOCK_UNREADABLE` and manual recovery instructions (verify no Shopfloor writer is active, delete the lock yourself, retry). `release` removes the lock only when the owner token matches; a mismatched token is refused with `STATE_LOCK_TOKEN_MISMATCH` and the foreign lock is left intact. Lock paths are checked for `..` segments, NUL characters and emptiness before any `mkdir`/`open` call. On Windows, write/rename/publish errors `EPERM`, `EBUSY`, `EACCES` and `ETXTBSY` fail closed as `STATE_LOCK_IO`; temporary files are cleaned up and no partial lock is left behind. Takeover errors use `STATE_LOCK_TAKEOVER_BUSY`, `STATE_LOCK_TAKEOVER_EXPIRED`, `STATE_LOCK_TAKEOVER_TICKET` and `STATE_LOCK_TAKEOVER_RACE`; unsafe paths use `STATE_LOCK_INVALID_PATH`.

### Auditor permissions

Blind acceptance runs under the `shopfloor-auditor` agent preset declared in `cordis.patch.yml`. Its tool surface is limited to `read`, `glob` and `grep`; a fail-closed tool guard (`src/auditor.ts`, loaded as `@mraibo/dsh-shopfloor/auditor`) also keeps every path inside the project root, makes `.dsh/` off limits, rejects home-relative `~` paths and disables the tools if the project root cannot be determined. The guard only restricts an agent whose live preset (or, as a fallback, recorded session preset) is `shopfloor-auditor`; other agents keep their tools. The prompt telling the auditor not to modify files is a redundant instruction, not the boundary. If DSH cannot mount the preset, acceptance fails instead of falling back to the parent agent's tools.

### Selecting models per role

Task subagents and the acceptance auditor use the DSH default model unless you configure a route for them in the plugin config. The options are passed to DSH as `agentOptions` when the subagent starts; `provider` and `model` select the route, and `reasoningEffort` and `maxTokens` are optional. For example, in the profile's `cordis.patch.yml`:

```yaml
- id: shopfloor
  name: @mraibo/dsh-shopfloor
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
- id: shopfloor
  name: @mraibo/dsh-shopfloor
  config:
    budget:
      mode: advisory
      maxRequests: 20
      maxTokens: 200000
```

`guardian_status` keeps its existing summary and adds the sanitized attempt journal and the advisory budget counters/limits, clearly labelled advisory; it never changes requirement statuses (only `guardian_update_requirement` does). Compact mode is the default: it clips long requirement/task texts (160/120 characters), summarizes non-running tasks by status and replaces the journal with attempt counts. `guardian_status({ detail: "full" })` prints complete texts, every task error/summary and each attempt record. An empty config preserves the previous behavior and task/acceptance output when no route is configured.

### Task subagent limits

Optional `limits` settings restrict task subagents. They are validated strictly at activation with `CONFIG_INVALID` and the exact configuration path, and attempts to loosen a policy fail with `CONFIG_POLICY_WEAKENING`. An empty config keeps the previous parsed configuration; the runner's defaults are the task depth cap of `1` and at most `4` concurrently started batch tasks.

- `limits.maxTaskDepth` — integer depth cap passed as `maxDepth` when a task subagent starts on the flat DSH 0.2.3+ activation path. The root agent is depth `0` and a task child is depth `1`, so the default (and the only accepted value) `1` forbids the task subagent from spawning grandchildren. `0` is rejected as `CONFIG_INVALID`; values above `1` are rejected as `CONFIG_POLICY_WEAKENING` because they would loosen the safe default.
- `limits.maxConcurrentTasks` — integer `1`..`4` limiting how many subagents `guardian_add_tasks` starts at once. The default is `4`; lower values reduce parallelism, while `0` or non-integers are rejected as `CONFIG_INVALID` and values above `4` as `CONFIG_POLICY_WEAKENING`. `guardian_add_task` keeps its single-task behavior.
- `limits.taskAgentPreset` — optional non-empty preset id passed as `agentPreset` only when task subagents start. The reserved `shopfloor-auditor` preset is rejected as `CONFIG_INVALID`. Blind acceptance always keeps its own `shopfloor-auditor` preset and guard unchanged.
- `limits.taskTools` — optional `{ allow?: string[], deny?: string[] }`. Tool names are trimmed non-empty strings of letters, digits, `.`, `_`, `:` or `-`, without duplicates; unknown fields, wrong types, empty entries and invalid names are rejected as `CONFIG_INVALID`. The policy is monotonic relative to its base: `allow` can only narrow the base allowed list and `deny` can only expand the base denied list; widening `allow` or dropping a base `deny` entry fails with `CONFIG_POLICY_WEAKENING`. With the default base `allow` is absent (all tools) and `deny` is empty.

DSH 0.2.3-alpha.4 `startActivation` has no `toolFilter` field; this is a DSH limitation, and Shopfloor does not pretend the field exists or simulate it. When `limits.taskTools` is set, the policy is delivered through the supported `agentPreset` parameter instead. `src/orchestrator.ts` resolves the base preset from `limits.taskAgentPreset`, or from the parent's live `agentPresets.composedPreset(ctx)` when no explicit preset is configured. It reads that base definition from `agentPresets.definitions`, clones its `plugins` array without mutating the original (replacing any earlier `shopfloor-task-tool-guard` row), and appends the guard row `{ id: 'shopfloor-task-tool-guard', name: '@mraibo/dsh-shopfloor/task-tool-guard', config: { allow?, deny? } }`. The dynamic preset id is deterministic (`shopfloor-task-<sha256(basePresetId + canonical policy).slice(0,16)>`), registered once per runner through `agentPresets.register`, and reused on later launches (or when the registry already has that id). The exported `@mraibo/dsh-shopfloor/task-tool-guard` plugin (`src/task-guard.ts`) registers a real `tools.guard` inside that dynamic preset, so every task launched with it is restricted to the configured allow/deny policy; if DSH has no `tools.guard`, guard activation fails instead of running unrestricted.

`src/index.ts` keeps the real root-level `tools.guard` predicate (`checkTaskTool`) as defense in depth. It tracks only active task `childId`s from successful activation until the result settles (`exec.agent.session.id` matches the activation `childId`) and applies the same allow/deny policy; parent agents, other agents and the auditor's own preset/guard are untouched. Without `limits.taskTools` no dynamic preset or guard row is created and the previous behavior is unchanged. If `limits.taskTools` is configured but DSH has no `agentPresets` service, no resolvable base preset (`composedPreset`/`taskAgentPreset`), no base definition with a `plugins` array, no `register`, or registration fails, the task launch fails closed with a clear error before `startActivation`; the task never runs without the requested policy.

No parallel fallback activations are started for a task: candidates are tried strictly one at a time.

```yaml
- id: shopfloor
  name: @mraibo/dsh-shopfloor
  config:
    limits:
      maxTaskDepth: 1
      taskAgentPreset: task-worker
      taskTools:
        allow: [read, glob, grep, edit, write]
        deny: [pwsh]
```

### HTTP request trust and SSE limits

Every HTTP route is registered with `auth: 'required'`, so the DSH web server rejects unauthenticated requests before they reach the plugin. In addition, every route (the read routes `/guardian/api/state` and `/guardian/api/events`, and the POST action routes `/guardian/api/init`, `/guardian/api/requirement`, `/guardian/api/requirement-done`, `/guardian/api/requirement-cancel`, `/guardian/api/blind-accept` and `/guardian/api/blind-accept-stop`) checks the request before resolving the session, reading the manifest or changing state. The `Host` header is required and must be a valid `host[:port]` authority whose hostname is loopback (`localhost`, `127.0.0.0/8`, `[::1]`) or is explicitly allowlisted in `http.trustedHosts`. Requests with `Sec-Fetch-Site: cross-site`, or with an `Origin` header whose host/authority (including port) does not exactly match `Host`, are rejected with `403`. The check is applied inside each route handler, so an exact route match cannot bypass it.

`http.trustedHosts` is an optional list of authorities (`host[:port]`) for reverse-proxy or LAN setups; entries must not include a scheme, path, userinfo or spaces. An entry without a port matches that host on any port, while an entry with a port matches only that port. By default only loopback hosts are accepted. Entries are validated when the plugin activates:

```yaml
- id: shopfloor
  name: @mraibo/dsh-shopfloor
  config:
    http:
      trustedHosts:
        - shopfloor.example:8443
        - 192.168.1.20
```

The SSE stream is limited to 8 concurrent connections per DSH session by default (connections without a session share one bucket); further connections receive `429` with a JSON error (`too-many-connections`) without opening the stream. The limit can be lowered with the optional monotonic `http.maxConnectionsPerSession` setting — an integer from `1` to `8`; values above `8` are rejected as `CONFIG_POLICY_WEAKENING` and non-integers or values below `1` as `CONFIG_INVALID`:

```yaml
- id: shopfloor
  name: @mraibo/dsh-shopfloor
  config:
    http:
      maxConnectionsPerSession: 4
```

Slots are released on `close`, `aborted` and `error`, and timers/subscriptions are cleaned up. The 15-second heartbeat is kept. If `res.write` signals backpressure, the handler waits for `drain` and keeps at most the latest pending snapshot instead of queueing frames; the stream stops writing when the response is destroyed or already ended.

## Detailed usage guide

This walkthrough follows one project from installation to a clean blind acceptance. Tool calls show their arguments and the result the agent receives. Task IDs, child IDs, timestamps and exact wording vary between runs.

### 1. Install the plugin

Install the published package into a profile that has the web UI:

```bash
dsh plugin --profile web add @mraibo/dsh-shopfloor
dsh --profile web
```

Or build a local checkout and add it to a profile:

```bash
git clone https://github.com/mrAibo/Schopfloor_DSH
cd Schopfloor_DSH
npm install
npm run build
dsh plugin --profile web add /absolute/path/to/Schopfloor_DSH
dsh --profile web
```

The plugin requires DSH >= 0.2.3, Node ^22.19 or >=24 and a profile with the web UI (see [Requirements](#requirements)). `dsh plugin` adds the package to the chosen profile and to its `dsh.profile.bundles`. A profile created this way starts with the `@deepseek-ai/dsh-base` bundle only; add `@deepseek-ai/dsh-web-app` to `dsh.profile.bundles` in the profile's `package.json` (replace the base bundle or add it alongside) before starting it. In DSH Desktop the profile is `desktop`; restart DSH Desktop after a profile change. A throw-away profile name instead of `web` keeps your main profile untouched.

After activation, the eight `guardian_*` tools are available to the agent, the bundled `shopfloor` Skill appears in the skill list, and the **Shopfloor** tab is available in the right sidebar. See [Installation](#installation) for version and package notes.

### 2. Turn requirements into a manifest

Start a DSH session in the project directory and give the requirements to the agent, for example:

> Use the `shopfloor` Skill. Requirements: 1. Add a login page at /login that rejects invalid passwords. 2. Export the user list to CSV from /settings.

Each list item (`1.`, `2)`, `-`, `*`, `- [ ]`) becomes one requirement. Items indented under another item stay part of it; headings and an introductory line ending with a colon are not requirements.

The Skill calls the tools below. The first call creates the manifest:

```js
guardian_init({
  text: "1. Add a login page at /login that rejects invalid passwords.\n2. Export the user list to CSV from /settings."
})
```

Expected result (requirement text and count follow the input):

```text
Manifest created with 2 requirements.

Progress: 0 of 2 requirements done.

R01 [open] Add a login page at /login that rejects invalid passwords.
R02 [open] Export the user list to CSV from /settings.

No active tasks.
```

The initial output is compact: requirement texts longer than 160 characters are clipped. Use `guardian_status({ detail: "full" })` when complete text is needed.

The manifest is stored in `.dsh/guardian-state.json` at the project root — the nearest ancestor directory with `.git`, or the session working directory when no ancestor has one. It survives restarts; there is one manifest per project root. Requirements are numbered `R01`, `R02`, ... and each starts as `open`. The parser accepts a numbered list or free text; empty input and duplicate requirement texts are rejected.

An existing manifest is never overwritten silently. Without `replace`, `guardian_init` fails with:

```text
A manifest already exists. Use guardian_add_requirement to append, or guardian_init with replace: true to start over (the old one is archived).
```

Append a requirement without touching existing statuses or tasks:

```js
guardian_add_requirement({ text: "3. Show a dark theme toggle in settings." })
```

```text
Added: R03 Show a dark theme toggle in settings.
```

`guardian_init({ text: "...", replace: true })` archives the old manifest under `.dsh/guardian-archive/` and starts over at `R01`; task numbering starts again at `T01`, and results from old subagents are ignored. Use it only for an intentional fresh start.

### 3. Run a task in an isolated subagent

Call `guardian_add_task` with a short title, a self-contained description, and the requirement IDs the task covers. The optional `artifacts` and `acceptance` fields form the task contract:

```js
guardian_add_task({
  title: "Login page",
  description: "Implement the login page at /login. Add focused tests in test/login.test.ts and run them.",
  requirementIds: ["R01"],
  artifacts: ["src/login.ts", "test/login.test.ts"],
  acceptance: ["Invalid passwords are rejected.", "The login tests pass."]
})
```

Expected result:

```text
Task T01 started in subagent <child-id> for R01. You will be notified when it finishes.
```

The call returns as soon as the subagent starts; the child ID varies. The task is `running`, and the covered requirements move from `open` to `in-progress`. The subagent sees only the task description, the verbatim text of the listed requirements, the artifact paths and the acceptance criteria, plus the standard instruction not to edit the Shopfloor state file. It does not see the parent conversation.

- `requirementIds` must contain at least one existing requirement ID, without duplicates. `done` and `cancelled` requirements are rejected; reopen a requirement with `guardian_update_requirement` before creating a follow-up task.
- `artifacts` is an optional non-empty array of project-relative file paths (up to 50 paths, 500 characters each). Absolute paths, drive-letter paths, empty/`.`/`..`/`.dsh` segments, NUL characters and duplicates are rejected. The artifact list and `acceptance` are fixed at creation; no later update or other tool can change them.
- `acceptance` is an optional non-empty array of non-empty, unique criteria (up to 50 criteria, 2,000 characters each after trimming). The criteria are passed to the subagent verbatim.
- A task uses one subagent at a time; fallback candidates are never activated in parallel for one task (see [Models for task and auditor roles](#models-for-task-and-auditor-roles)).

When the subagent finishes, the task result is recorded without changing requirement statuses:

- Success and a passing evidence check: `T01 [done] Login page`. The task summary includes the result and, when a model route is configured, the route actually used.
- Activation failure: the task is `failed` with the sanitized error and attempt details; requirements promoted by this task return to `open` if no other running task covers them. The `guardian_add_task` call itself raises the launch error.
- Runtime failure after activation: the task is `failed` with the sanitized error and is not retried automatically, because the subagent may already have produced side effects.
- Evidence failure: every transition to `done` runs the deterministic gate over declared `artifacts`. If a declared file is missing, empty, not a regular readable file, or resolves outside the project root (including into `.dsh`), the task becomes `failed`, not `done`, and its error lists the failures. Example:

```text
Evidence gate failed: T01 artifact "src/login.ts" [EVIDENCE_MISSING] Artifact "src/login.ts" is missing.
```

A task without declared `artifacts` has no file evidence check; a task without either optional field keeps the previous result format. Task IDs are `T01`, `T02`, ...; failed tasks remain in the history and are shown in status and the sidebar tab.

#### Run independent tasks in parallel

When several tasks are independent and touch disjoint files, start them together with `guardian_add_tasks` instead of waiting for each one. The batch accepts up to 16 task objects with the same fields and contract as `guardian_add_task`:

```js
guardian_add_tasks({
  tasks: [
    { title: "Login page", description: "Implement the login page in src/login.", requirementIds: ["R01"], artifacts: ["src/login.ts"], acceptance: ["Login tests pass."] },
    { title: "CSV export", description: "Add CSV export in src/export.", requirementIds: ["R02"], artifacts: ["src/export.ts"], acceptance: ["Export tests pass."] },
  ],
})
```

`limits.maxConcurrentTasks` bounds how many task subagents are started at once (default `4`, allowed `1`..`4`). The call waits until every task has finished or failed and then writes every task result to the manifest; output lines are ordered like the input and failed starts are reported individually without cancelling the other tasks:

```text
Batch finished (2 task(s)):
T01 [done] Login page -> R01 — ...
T02 [done] CSV export -> R02 — ...
```

Every task in a batch has the same evidence gate, fallback and attempt-journal behavior as a single task. Requirements move to `in-progress` when their task starts but are never marked `done` automatically. If the tool call is aborted, tasks that have not started yet are skipped with `Task N not started: ...`; already-started subagents are awaited and their results recorded, and no new tasks from the cancelled call are launched. Do not batch tasks that may edit the same files or depend on each other: they share one workspace, so use separate sequential `guardian_add_task` calls for those. Without an explicit `limits.maxConcurrentTasks` the default batch concurrency is `4`.

### 4. Check status and update a requirement

`guardian_status` reads the manifest and shows requirements, tasks, the attempt journal and advisory budget counters without changing anything. It returns a compact summary by default to save context tokens; pass `detail: "full"` when you need complete texts and every attempt record:

```js
guardian_status({})
```

Example after `T01` finished:

```text
Progress: 0 of 3 requirements done.

R01 [in-progress] Add a login page at /login that rejects invalid passwords.
R02 [open] Export the user list to CSV from /settings.
R03 [open] Show a dark theme toggle in settings.

No active tasks.

Other tasks: 1 (done: 1)
T01 [done] Login page

Attempt journal (advisory, sanitized):
  compact view: 1 task attempt(s), 0 acceptance attempt(s); pass detail:"full" to print each record.

Budget (advisory only — never blocks tasks or acceptance):
  not configured.
```

IDs, timestamps and attempt details vary. With `detail: "full"`, the journal prints one line per attempt and a configured route also shows `provider=`, `model=`, `reasoningEffort=` and `maxTokens=` (and `slot=`); configured advisory budgets are shown with `maxRequests`/`maxTokens` and token usage as `unknown`. A failed task appears under `Other tasks` (up to 10 failed tasks with errors in compact mode); use `detail: "full"` for every failure.

Only `guardian_update_requirement` changes a requirement status. After you inspect the task result and verify the work yourself, mark it done:

```js
guardian_update_requirement({ id: "R01", status: "done", note: "Login tests pass." })
```

```text
R01 is now done.
```

The allowed statuses are `open`, `in-progress`, `done` and `cancelled`. `note` is optional; an empty string clears an existing note. Cancelling a requirement asks the user for confirmation in a DSH dialog (`Cancel requirement R01?`, options `Yes`/`No`); only a confirmed `Yes` changes it. Without the user-questions service, or when the answer is not `Yes`, the tool leaves the requirement unchanged and reports why. Unknown requirement IDs are rejected.

Several decisions can be applied in one atomic call. Pass `updates` instead of `id`/`status`/`note` (never both); the array may contain 1..100 objects with only `id`, `status` and an optional `note`. Every id, status and note is validated first, duplicates and unknown ids are rejected, all updates are written under one lock/CAS revision change, and a failure or a declined cancellation leaves every requirement unchanged. If any update cancels a requirement, the user gets one confirmation dialog covering all cancellations; other updates in the same batch are applied only after `Yes`. The single-decision format and its messages are unchanged.

```js
guardian_update_requirement({
  updates: [
    { id: "R01", status: "done", note: "Login tests pass." },
    { id: "R02", status: "done" },
    { id: "R03", status: "in-progress" },
  ],
})
```

```text
Updated 3 requirements: R01 is now done; R02 is now done; R03 is now in-progress.
```

`guardian_add_task` is the only other operation that moves a requirement from `open` to `in-progress`; it never marks a requirement done or cancelled. Completed tasks and blind acceptance never change requirement statuses.

### 5. Requirement and task lifecycle

Requirement status:

```text
open ──(guardian_add_task)──▶ in-progress ──(guardian_update_requirement)──▶ done
  ▲                                      │
  └── failed task launch rollback ───────┘

any status ──(guardian_update_requirement, cancelled needs user confirmation)──▶ cancelled
```

`guardian_update_requirement` can also move a requirement back to `open` or `in-progress`. When `guardian_add_task` fails to activate a subagent, requirements it just promoted return to `open` if no other running task covers them; a runtime or evidence failure leaves them `in-progress` for you to retry. State changes use the per-project lock and revision CAS described under [State lock](#state-lock).

Task status:

```text
guardian_add_task ──▶ running ──(success + evidence gate)──▶ done
                          ├──(activation, runtime or evidence failure)──▶ failed
                          └──(guardian_resume after lost subagent)──▶ interrupted
```

Tasks have no direct update tool: the orchestrator records their transitions, and `guardian_resume` marks stale running tasks as `interrupted`. Requirement statuses and task statuses are separate: a failed task leaves its requirements `in-progress` until you retry or update them.

### 6. Run blind acceptance

When all requirements are done, call:

```js
guardian_blind_accept({})
```

Expected clean result:

```text
Blind acceptance report:
No mismatches
```

The call waits for a fresh subagent in the read-only `shopfloor-auditor` preset. The reviewer receives the original requirements text and the project path (plus declared artifacts/acceptance criteria and the deterministic evidence result when any task declares them) and can use only `read`, `glob` and `grep` inside the project. `.dsh/` and all `guardian_*` tools are unavailable to it. The report is saved as the manifest's last acceptance report and appears in `guardian_status` (as `Last blind acceptance (at):`) and in the Shopfloor tab. See [Auditor permissions](#auditor-permissions).

If the reviewer finds mismatches, the tool returns them under `Blind acceptance report:` instead of `No mismatches`. Blind acceptance never changes requirement or task statuses: reopen affected requirements with `guardian_update_requirement` (`in-progress`), fix the work, mark them `done`, and run `guardian_blind_accept` again. If there is no manifest yet, the result is:

```text
No manifest yet. Call guardian_init first.
```

When tasks declared `artifacts`, a deterministic evidence check runs before the reviewer and is stored in the acceptance report. If a previously produced file was removed, emptied or made invalid after the task finished, the report fails even if the reviewer says `No mismatches`, for example:

```text
Blind acceptance report:
Deterministic evidence check: FAILED (1 failure(s)).
- T01 artifact "src/login.ts": EVIDENCE_MISSING — Artifact "src/login.ts" is missing.

The reviewer replied "No mismatches", which is overridden by the deterministic evidence failure above.
```

The result is stored in the acceptance record's `evidence` field when any task declared artifacts or acceptance criteria. Old tasks without evidence keep the previous acceptance format.

### 7. Open the Shopfloor tab

In the DSH Web UI or DSH Desktop, open the right sidebar and choose **Shopfloor**. The tab shows, from top to bottom:

- progress as `N of M done` with a count per status (cancelled requirements are not part of the total);
- a card that says what is happening and what to do next, with **Continue** and **Blind acceptance**. The next sensible step is the filled button: Continue while work remains, Blind acceptance once every requirement is done. While tasks run, the card lists them with elapsed time; while a review runs, **Stop review** replaces the review button. A review older than the last requirement change no longer counts as the final check;
- every requirement as a card with a coloured status, and **+ Add requirement** below the list. Click a card to read the full text and to reach **Confirm done** and **Cancel requirement**; both ask once more before anything changes. A requirement whose last task failed or was interrupted is marked "needs attention";
- every task with its error or summary;
- the last review with one of three verdicts: "Everything matches", "Mismatches found" or "The review did not finish" (for example a provider limit), plus the file check result.

**Compact** and **Detailed** above the requirements collapse or expand all cards. If the saved state file is damaged, the tab says so and names the file instead of looking like an empty project.

The tab is bound to the current DSH session and resolves that session's project through DSH; after a DSH restart it finds the project without a new `guardian_*` call. If DSH cannot resolve the session, the plugin falls back to the session→project mapping learned from earlier `guardian_*` calls in that session; an explicit session never falls back to another project.

In the empty state, paste a list and press **Create list**, or press **Start Shopfloor**. Once requirements exist the same action is called **Continue**. It sends `/shopfloor` into the current DSH chat through the session's `prompt` API, so the Skill starts without typing the command; if the session is not attached or the prompt is rejected, the tab shows an inline error and leaves the state unchanged. The Start button itself adds no HTTP mutation; the manifest actions below use dedicated POST routes.

For quicker access, the chat header also has a compact **Shopfloor** button registered in the `conversation.session.header.actions` slot. It opens or focuses the sidebar tab and shows a small activity dot while a task or a review is running (the tooltip then changes to "Shopfloor is working"). When a session with unfinished requirements is shown, the tab opens automatically once if the viewport is wider than 768px (with a short retry if the sidebar is still initializing); pressing **+** in the right sidebar remains available as the manual fallback. The header button and the tab share one SSE connection per session, so the activity indicator does not add a second stream.

The tab subscribes to `/guardian/api/events` (SSE) and refreshes after every state change without a browser refresh; it reconnects if the stream drops. The HTTP routes require a valid `Host` and reject `Sec-Fetch-Site: cross-site` or an `Origin` that does not match `Host` (`403`). SSE is limited per session (default 8 streams; further connections get `429` JSON `too-many-connections`). See [HTTP request trust and SSE limits](#http-request-trust-and-sse-limits) for configuration.

The explicit sidebar actions call JSON POST routes with the same trust check and session binding as the read routes. Bodies must be JSON objects (content type `application/json`, otherwise `415`), up to 1 MiB (`413` `payload-too-large`), with unknown fields rejected (`400`); other methods get `405`. `POST /guardian/api/init` (`{ session, text }`) creates a manifest without replacing an existing one (`409` if it already exists); `POST /guardian/api/requirement` (`{ session, text }`) appends requirements; `POST /guardian/api/requirement-done` (`{ session, id, note? }`) marks one requirement done; `POST /guardian/api/requirement-cancel` (`{ session, id, note? }`) marks it cancelled after the user's in-tab confirmation; `POST /guardian/api/blind-accept` (`{ session }`) starts the guarded blind acceptance for a live agent session and stores its report (`409` `ACCEPTANCE_RUNNING` if one is already running for the project); and `POST /guardian/api/blind-accept-stop` (`{ session }`) stops it without saving a report (the stopped request answers `409` `ACCEPTANCE_STOPPED`). Confirm done and Cancel are two-step user actions in the tab and go through the same guarded state service as `guardian_update_requirement`, which remains the way the model changes statuses. Blind acceptance needs a live agent and a configured runner; otherwise the route answers `409 agent-unavailable` or `503 blind-accept-unavailable`.

### 8. Recover after a crash or restart

If DSH crashed or restarted while a task was running, call `guardian_resume` in the project session:

```js
guardian_resume({})
```

It reloads the manifest from disk, leaves `running` tasks whose subagents are still alive in this process running, and marks every other `running` task as `interrupted`:

```text
Progress: 0 of 1 requirements done.

R01 [in-progress] Add a login page at /login that rejects invalid passwords.

No active tasks.

Other tasks:
T01 [interrupted] Login page

Interrupted tasks (their subagents were lost; re-run if needed): T01 Login page
```

If live subagents still exist in the current process, the output has an `Active tasks:` section and a `Still running (live subagents in this process): ...` line instead of an interrupted line for them. `guardian_resume` does not relaunch lost work; create a new task with `guardian_add_task` for the same requirement (it remains `in-progress`), or inspect existing artifacts first. If there is no manifest, the result is `No manifest yet. Call guardian_init with the requirements text.`

After an intentional `guardian_init` with `replace: true`, old tasks are archived with the old manifest, task IDs start again at `T01`, and late results from old subagents are ignored.

### 9. Configuration recipes

All settings belong under the plugin's `config:` block in the profile's `cordis.patch.yml`. The parser is strict: unknown roles, unknown fields and wrong types fail activation with `CONFIG_INVALID` and the exact configuration path; attempts to loosen a policy fail with `CONFIG_POLICY_WEAKENING`. With no `config:` (or an empty object) the previous behavior is preserved. The sections above give the complete rules; the examples below match the supported structure.

#### Models for task and auditor roles

```yaml
- id: shopfloor
  name: @mraibo/dsh-shopfloor
  config:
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
      auditor:
        provider: our-free-model
        model: deepseek-v4.1-flash-free
```

`models.task` is used for task subagents and `models.auditor` for blind acceptance. A role's primary route may set `provider`, `model`, `reasoningEffort` and `maxTokens`; each fallback may contain only those four fields and inherits omitted values from the primary. `fallbacks` must be a non-empty array of non-empty route objects and `effortLadder` a non-empty array of unique non-empty strings. Candidates are tried in order: the primary route, then each fallback. On each route the base `reasoningEffort` is tried first and then only lower ladder steps (if no base effort is set, the ladder is used; a base not present in the ladder is tried before the ladder). Higher steps are never tried. `quota`/`transient` and `effort`/`model-unavailable` activation errors advance to the next candidate; `permanent`, `unknown` and `cancelled` stop; runtime failures are recorded but never retried. The actual route and fallback reason are stored in the task result/error and attempt journal without secrets. See [Selecting models per role](#selecting-models-per-role).

#### Task subagent limits

```yaml
- id: shopfloor
  name: @mraibo/dsh-shopfloor
  config:
    limits:
      maxTaskDepth: 1
      taskAgentPreset: task-worker
      taskTools:
        allow: [read, glob, grep, edit, write]
        deny: [pwsh]
```

- `maxTaskDepth` is the DSH depth cap passed as `maxDepth` to task subagents on the DSH 0.2.3+ flat activation path. The root agent is depth 0 and a task child is depth 1; the safe default is `1` and is the only accepted value — `1` prevents grandchildren, `0` is rejected as `CONFIG_INVALID`, and values above `1` are rejected as `CONFIG_POLICY_WEAKENING`.
- `taskAgentPreset` is an optional non-empty preset id passed as `agentPreset` only to task subagents. `shopfloor-auditor` is reserved and rejected; blind acceptance always keeps its own `shopfloor-auditor` preset and guard.
- `taskTools` is an optional strict `{ allow?: string[], deny?: string[] }` tool policy. Tool names are trimmed non-empty strings of letters, digits, `.`, `_`, `:` or `-`, without duplicates; unknown fields, wrong types, empty entries and invalid names are rejected. `allow` can only narrow the base allowed list and `deny` can only expand the base denied list; loosening gives `CONFIG_POLICY_WEAKENING`. The default base allows all tools and denies none.
- DSH 0.2.3-alpha.4 `startActivation` has no `toolFilter` field. When `taskTools` is set, Shopfloor instead clones the base preset (`limits.taskAgentPreset` or the parent's composed preset) into a deterministic dynamic `agentPreset`, appends the `shopfloor-task-tool-guard` row (`@mraibo/dsh-shopfloor/task-tool-guard`), registers it once via `agentPresets.register`, and passes that preset to task subagents; a root-level `tools.guard` is kept as defense in depth. This requires DSH's `agentPresets` service and a resolvable base preset with a `plugins` array; if any prerequisite is missing or registration fails, the task launch fails closed before `startActivation`. Legacy DSH without `agentPresets` cannot enforce `taskTools`. Without `taskTools`, no dynamic preset or guard row is created. See [Task subagent limits](#task-subagent-limits).

#### HTTP trust and SSE limit

```yaml
- id: shopfloor
  name: @mraibo/dsh-shopfloor
  config:
    http:
      trustedHosts:
        - shopfloor.example:8443
        - 192.168.1.20
      maxConnectionsPerSession: 4
```

`trustedHosts` is an optional list of `host[:port]` authorities. By default only loopback hosts (`localhost`, `127.0.0.0/8`, `[::1]`) are accepted. Entries must not contain a scheme, path, userinfo or spaces; an entry without a port matches the host on any port, and an entry with a port matches only that port. All HTTP routes, including the five POST action routes, require `Host`, reject `Sec-Fetch-Site: cross-site`, and reject an `Origin` whose host/authority (including port) does not exactly match `Host`; failures return `403` before reading state or opening SSE.

`maxConnectionsPerSession` can only lower the SSE limit: integer `1` through `8`, default `8`. Further connections get `429` JSON `too-many-connections`; slots are released on `close`/`aborted`/`error`, and the 15-second heartbeat and backpressure handling remain. See [HTTP request trust and SSE limits](#http-request-trust-and-sse-limits).

#### Advisory budget and attempt journal

```yaml
- id: shopfloor
  name: @mraibo/dsh-shopfloor
  config:
    budget:
      mode: advisory
      maxRequests: 20
      maxTokens: 200000
```

`budget` is advisory only and never blocks task or acceptance execution. `mode` may only be `advisory` (the default); `hard` and unknown modes are rejected with `CONFIG_INVALID` at `budget.mode` rather than simulated. `maxRequests` (`1`..`1000000`) and `maxTokens` (`1`..`1000000000`) are advisory limits; because DSH does not expose exact token usage, `guardian_status` reports tokens as `unknown` and counts recorded attempts. The attempt journal is system-owned and sanitized; it records role, effective route, time, classification and fallback flag, and is shown by `guardian_status`. See [Attempt journal and advisory budgets](#attempt-journal-and-advisory-budgets).

### MVP limitations and deferred R10

The [MVP limitations](#mvp-limitations) section below is the full list. In brief: independent tasks can run in parallel through `guardian_add_tasks` (bounded by `limits.maxConcurrentTasks`), but task dependencies and ordering are not implemented yet; there is one manifest per project root; the sidebar tab is not read-only for explicit manifest actions (Create list, Add requirement, Confirm done, Cancel requirement, Blind acceptance), while the model still changes statuses through `guardian_update_requirement`; the HTTP API relies on DSH route admission plus the Host/Origin/Sec-Fetch-Site check.

The bounded task-dependency DAG (task `blockedBy`/dependencies, graph validation with hard limits, iterative cycle detection, and waiting for blockers) is deferred candidate R10 and is not implemented. Tasks are independent today; no dependency fields, validator or tests exist. If dependencies are introduced later, they must be implemented independently (no AGPL-3.0-only code or tests copied) and meet the hard limits and validation rules listed under [MVP limitations](#mvp-limitations).

## MVP limitations

- Independent tasks can run in parallel through `guardian_add_tasks` (up to 16 per batch; at most `limits.maxConcurrentTasks` start at once, default `4`). `guardian_add_task` remains the single-task call. Tasks with dependencies are not ordered — bounded DAG support is still deferred (next bullet).
- Deferred candidate — bounded task dependencies (DAG): tasks are independent today and no `blockedBy`/dependency field or graph validation exists. If dependencies are ever added (following the ideas of `domain/dag.js` from `dsh-swarm-orchestrator`, implemented independently — no AGPL-3.0-only code or tests copied), the graph must be validated before any task starts with hard limits: maximum task and edge counts, id length and format, and rejection of duplicate ids and unknown references; cycles must be discovered iteratively and a cyclic graph rejected; and a task must not start until all of its blockers have completed.
- Task start gates check that a task references at least one existing requirement, without duplicate IDs and without `done`/`cancelled` requirements. Tasks that declare `artifacts` also run the deterministic evidence gate on every transition to `done` and during blind acceptance; tasks without declared artifacts get no file check (`src/gates.ts` is the seam for more).
- One manifest per project root (the nearest ancestor with `.git`, else the working directory).
- The tab's layout and actions are described in [Open the Shopfloor tab](#7-open-the-shopfloor-tab). The model still changes statuses only through `guardian_update_requirement`; the sidebar actions use the same guarded state service, and Blind acceptance never changes requirement statuses. The Blind acceptance button requires a live agent session (`409` otherwise) and a configured runner (`503` otherwise).
- The tab needs DSH to resolve the session's directory (or a prior `guardian_*` call in that session); otherwise it shows "No requirements yet" for that session.
- The HTTP API (`GET /guardian/api/state`, `GET /guardian/api/events`, and the POST action routes) has no login of its own: it relies on DSH route admission (`auth: 'required'`), with the Host/Origin/Sec-Fetch-Site trust check and the per-session SSE connection limit described above. POST bodies must be JSON objects up to 1 MiB with known fields; other methods get `405`.
- Live-checked in a headless DSH 0.2.2-rc.1 profile (see `docs/install-check.md`): `guardian_init`, `guardian_blind_accept`, the `shopfloor-auditor` preset and its guard were exercised with a real model, and the auditor's `write`, `pwsh` and `guardian_update_requirement` calls were rejected by the guard. Task subagents were started with a separate task route and the auditor with its own route, proving distinct per-role `agentOptions`. The task run hit an external provider quota after writing its file. The sidebar tab was checked live in DSH Desktop 0.2.3-alpha.4: before the rename (as Guardian) it opened from the right sidebar, showed the empty state, and updated over SSE after `guardian_init` and `guardian_update_requirement`; after the rename, `dsh-schopfloor` 0.1.0 was installed into the desktop profile and, after a DSH Desktop restart, the **Shopfloor** tab opened from the right sidebar with the empty state. The cancel dialog, end-to-end Skill invocation, SSE updates in the renamed tab, and `dsh plugin add` of the `.tgz` remain covered by unit tests and mocks only.

## Publishing

For the maintainer. Order matters:

1. GitHub: push to `mrAibo/Schopfloor_DSH` and add the topic `dsh-plugin` (catalogs may pick it up automatically).
2. npm: `npm login`, then `npm publish --access public` (`prepublishOnly` builds).
3. Catalog: open a PR to `awesome-dsh-plugin` (see below).

The `.github/workflows/release.yml` workflow can do steps 2–3 automatically. A published GitHub release runs npm publish and opens the catalog PR; a manual `workflow_dispatch` run can enable either step with `publish_npm` / `publish_catalog`. Configure repository secret `NPM_TOKEN` for npm, and `CATALOG_TOKEN` for the catalog PR (optional repository variables `CATALOG_REPO`, `CATALOG_FORK` and `CATALOG_BASE` override the defaults `awesome-dsh-plugin/awesome-dsh-plugin`, `mrAibo/awesome-dsh-plugin` and `main`). Without `CATALOG_TOKEN` the catalog step fails with a clear configuration error instead of pretending to publish.

### Публикация (по-русски)

Для мейнтейнера. Порядок важен:

1. GitHub: запушить в `mrAibo/Schopfloor_DSH` и добавить topic `dsh-plugin` (каталоги могут подхватить его автоматически).
2. npm: `npm login`, затем `npm publish --access public` (`prepublishOnly` соберёт код).
3. Каталог: открыть PR в `awesome-dsh-plugin` (шаги ниже).

Автоматизация: `.github/workflows/release.yml` запускается на опубликованный GitHub release и вручную через `workflow_dispatch` (входы `publish_npm` и `publish_catalog`). Для npm нужен секрет `NPM_TOKEN`, для PR в каталоге — `CATALOG_TOKEN`; переменные `CATALOG_REPO`, `CATALOG_FORK`, `CATALOG_BASE` при необходимости переопределяют репозиторий, форк и базовую ветку. Без `CATALOG_TOKEN` шаг каталога завершается понятной ошибкой конфигурации, а не имитацией публикации.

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
