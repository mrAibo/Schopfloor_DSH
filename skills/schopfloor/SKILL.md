---
name: schopfloor
description: Use when the user gives a list of requirements for a larger piece of work. Tracks them in a numbered manifest, runs each task in an isolated subagent and verifies the result by blind acceptance via the guardian_* tools.
---

# Schopfloor

Work through the `guardian_*` tools so no requirement is lost.

1. `guardian_init` with the user's requirements verbatim. If the manifest exists, do not pass `replace` unless the user asked for a fresh start. New requirements that appear later: `guardian_add_requirement`.
2. Split the work into units. Independent units that touch disjoint files should be started together with `guardian_add_tasks` (title, self-contained description and `requirementIds` for each; optional `artifacts`/`acceptance`); the batch runs in parallel and waits until every task has a result. Do not wait for one independent task before starting the next. Dependent or overlapping units use sequential `guardian_add_task` calls. A task runs in an isolated subagent that does not see this conversation, so put everything it needs into the description.
3. When tasks report back, check the result, then set the status with `guardian_update_requirement` (`in-progress`, `done`). Only this tool changes requirement status.
4. When everything is done, call `guardian_blind_accept`: an auditor in the `schopfloor-auditor` preset (only the original text and the project path, read-only tools `read`/`glob`/`grep` inside the project, no `.dsh/` or `guardian_*` tools; the guard enforces these rights) checks each requirement. Fix what it reports and repeat.
5. At the start of a resumed session (or after a crash/restart) call `guardian_resume`; it lists interrupted tasks to start again. `guardian_status` shows the current state.

Never cancel or drop a requirement yourself: only the user can cancel one, and the tool asks them to confirm. The Schopfloor tab in the right sidebar shows progress live.
