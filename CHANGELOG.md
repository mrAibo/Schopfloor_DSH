# Changelog

## 0.1.0 — 2026-12-16

First release.

- Numbered requirements manifest (`R01`, `R02`, ...) stored in `.dsh/guardian-state.json` inside the project; survives restarts.
- Seven agent tools: `guardian_init`, `guardian_add_requirement`, `guardian_status`, `guardian_add_task`, `guardian_update_requirement`, `guardian_blind_accept`, `guardian_resume`.
- Tasks run in isolated subagents that see only their description and the requirements they cover.
- Blind acceptance: a fresh subagent gets only the original requirements text and the project path.
- Only `guardian_update_requirement` changes requirement status; cancelling asks the user to confirm.
- "Guardian" tab in the right sidebar (en / zh / ru) with progress, requirements and tasks.
- Bundled Skill `requirement-guardian`.
