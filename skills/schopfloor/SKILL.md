---
name: schopfloor
description: Use when the user gives a list of requirements for a larger piece of work. Tracks them in a numbered manifest, runs each task in an isolated subagent and verifies the result by blind acceptance via the guardian_* tools.
---

# Schopfloor

Work through the `guardian_*` tools so no requirement is lost.

1. `guardian_init` with the user's requirements verbatim. If the manifest exists, do not pass `replace` unless the user asked for a fresh start. New requirements that appear later: `guardian_add_requirement`.
2. Split the work into units. Independent units that touch disjoint files should be started together with `guardian_add_tasks` (title, self-contained description and `requirementIds` for each; optional `artifacts`/`acceptance`); the batch runs in parallel and waits until every task has a result. Do not wait for one independent task before starting the next. If the batch call is aborted, tasks not yet started are skipped and not created. Dependent or overlapping units use sequential `guardian_add_task` calls. A task runs in an isolated subagent that does not see this conversation, so put everything it needs into the description.
3. When tasks report back, check the result, then set the status with `guardian_update_requirement` (`in-progress`, `done`). Group independent decisions into one atomic batch (`updates: [{ id, status, note? }]`, up to 100) instead of one call per requirement; single-decision calls remain valid, and a batch containing `cancelled` waits for one user confirmation. As the agent, change requirement statuses only through this tool; the user can also mark a requirement done explicitly in the sidebar.
4. When everything is done, call `guardian_blind_accept`: an auditor in the `schopfloor-auditor` preset (only the original text and the project path, read-only tools `read`/`glob`/`grep` inside the project, no `.dsh/` or `guardian_*` tools; the guard enforces these rights) checks each requirement. Fix what it reports and repeat.
5. At the start of a resumed session (or after a crash/restart) call `guardian_resume`; it lists interrupted tasks to start again. `guardian_status` shows the current state in a compact form by default; use `guardian_status({ detail: "full" })` when you need complete requirement texts, task details or every attempt record.

Never cancel or drop a requirement yourself: only the user can cancel one, and the tool asks them to confirm. The Schopfloor tab in the right sidebar shows progress live; its explicit user actions can parse pasted requirements in the empty state, add a requirement, confirm a requirement as done, cancel it with confirmation, and start or stop blind acceptance for the live session. Statuses still change only through `guardian_update_requirement` for the agent.
