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

- Если `init` с `replace` случился между `runner.run` и первым `updateTask`, новый субагент остаётся без обработчика результата, а ошибка маскируется кодом UNKNOWN_TASK — `src/orchestrator.ts`.
- Требования остаются in-progress после падения `runner.run`; `guardian_resume` помечает живые задачи interrupted.
- На Windows `rename` без повтора при EPERM; аудитор «слеп» только промптом, не правами.

## Правки без автопилота

<!-- дата — что — почему; пишет обычная сессия, следующая сборка разбирает -->
