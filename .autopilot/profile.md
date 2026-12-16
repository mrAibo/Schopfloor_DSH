# Профиль проекта

## Команды
- полная проверка: `npm run check`
- `npm run build` (tsc -p tsconfig.json)
- `npm test` (node --test "lib/**/*.test.js")

## Стек
package.json

## Подводные камни
- `lib/` — результат сборки, тесты гоняются по нему: перед `node --test` нужен `npm run build`.
- Вживую плагин не запустить без ключа DeepSeek: вкладка, `guardian_add_task`, `guardian_blind_accept` и диалог отмены проверены только юнит-тестами и моками.
- `guardian_init` с `replace` архивирует старый манифест в `.dsh/guardian-archive/`; номера задач после него идут с T01, поздний результат старого субагента отбрасывается по childId.
- Статусы требований ставит только модель (`guardian_update_requirement`); задача и слепая приёмка их не меняют. Отмена требует диалога через `userQuestions`.
- Промпт аудитора не должен содержать слов «task/status» — это проверяет тест.
- `.claude/` и `brief.md` в корне — не часть пакета.
