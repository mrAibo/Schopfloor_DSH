<!-- autopilot:progress -->
# dsh-requirement-guardian — что осталось

Последняя сборка: `.autopilot/2026-12-16-dsh-requirement-guardian/` — плагин собран, 26 тестов зелёные, слепая приёмка сошлась (25 из 25), вживую в DeepSeek Harness не запускался.

## Договорились — не пересматривать

- Автор Aleksej Voronin, лицензия MIT, README на английском, «Публикация» продублирована по-русски — бриф, дополнения.
- Требование снимается только через диалог с пользователем; статусы требований ставит модель, а не задачи и не приёмка — бриф, дополнения.
- Push в `mrAibo/Schopfloor_DSH` и topic `dsh-plugin` — только после отдельного вопроса; `npm publish` и PR в каталог — за пользователем.
- Skill подключается через `@deepseek-ai/dsh-skill-filesystem` и `cordis.patch.yml`, не через `ctx.skills`.

## Не доделано

- Push и topic `dsh-plugin` не сделаны — ждут отдельного вопроса.
- `npm publish` и PR в `awesome-dsh-plugin` — за пользователем; поля `awesome-dsh-plugin-entry.yml` не сверены со схемой каталога.
- Живая проверка в DSH: вкладка Guardian, `guardian_add_task`, `guardian_blind_accept`, диалог отмены, загрузка Skill, состояние после перезапуска — нужен вход в DeepSeek.
- GitHub Actions на сервере ещё не запускались.

## Известные баги

- Аудитор «слеп» только промптом, не правами на файловую систему/инструменты.

## Правки без автопилота

- 2026-12-17 — аудит и исправления (`store.ts`, `service.ts`, `orchestrator.ts`, `tools.ts`, `http.ts`, `client.js`, тесты, `README.md`, `SKILL.md`, `docs/install-check.md`) — устранены гонки при `replace`, откат `in-progress` при сбое запуска, ложный `interrupted` в `resume` для живых задач, retry при `EPERM`/`EBUSY` в `rename`, очистка `.tmp`, fallback корня в HTTP, отображение задач/заметок/приёмки в UI.
<!-- дата — что — почему; пишет обычная сессия, следующая сборка разбирает -->
