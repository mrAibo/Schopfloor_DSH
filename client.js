// Вкладка «Schopfloor» в правой панели DSH. Классический скрипт: React берётся у хоста.
window.__ModuleLoader__.load({
  id: 'dsh-schopfloor',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const TAB_ID = 'dsh-schopfloor:panel'
    const STREAM_PATH = '/guardian/api/events'
    const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

    // The tab chip and the sidebar guide both draw this glyph beside the title.
    // icon.svg is package metadata for DSH/Market; the sidebar needs a React
    // component because it renders the title through a slot.
    function SchopfloorIcon(props) {
      const size = props && typeof props.size === 'number' ? props.size : 16
      return h('svg', {
        width: size, height: size, viewBox: '0 0 36 36', fill: 'none',
        className: props && props.className, 'aria-hidden': 'true',
        style: { flex: 'none', color: 'currentColor' },
      },
      h('rect', { x: 7, y: 6, width: 22, height: 24, rx: 3, stroke: 'currentColor', strokeWidth: 2 }),
      h('path', { d: 'M12 13l2 2 3-3.5M12 21l2 2 3-3.5', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' }),
      h('path', { d: 'M20 14h5M20 22h5', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' }))
    }

    const T = {
      en: {
        title: 'Schopfloor', desc: 'Requirements, tasks and acceptance progress',
        quickOpen: 'Open Schopfloor', working: 'Schopfloor is working',
        progress: (n, m) => `${n} of ${m} done`, percent: (n) => `${n}%`,
        compact: 'Compact', detailed: 'Detailed', view: 'View',
        reqs: 'Requirements', tasks: 'Tasks', active: 'Active tasks', none: 'No tasks yet. The agent creates them when it starts working.',
        acceptance: 'Blind acceptance', noAcceptance: 'Not reviewed yet. When everything is done, a fresh reviewer compares the project with your requirements.',
        evidence: 'File check',
        evidencePass: 'Passed', evidenceFail: 'Failed',
        verdictPass: 'Everything matches', verdictFail: 'Mismatches found',
        attempts: (n) => `${n} attempt(s)`,
        connecting: 'Loading…', emptyTitle: 'No requirements yet',
        empty: 'Paste your requirements as a list, or describe them to the agent in the chat.',
        start: 'Start Schopfloor', starting: 'Starting Schopfloor…',
        startHint: 'Sends /schopfloor to this chat.',
        startError: 'Could not start Schopfloor. Open a chat session and try again.',
        pastePlaceholder: 'Paste a numbered list of requirements (1. …, 2. …)…',
        parse: 'Create list', parsing: 'Creating…',
        parseError: 'Could not create the list.',
        addRequirement: '+ Add requirement',
        addPlaceholder: 'New requirement(s), e.g. 14. Export the report to Markdown.',
        add: 'Add', adding: 'Adding…',
        addError: 'Could not add the requirement.',
        confirmDone: 'Confirm done',
        confirmDoneQuestion: 'Mark this requirement as done?',
        confirm: 'Confirm',
        doneError: 'Could not mark the requirement as done.',
        blind: 'Blind acceptance', blinding: 'An independent reviewer is checking the project…',
        blindError: 'Could not run blind acceptance.',
        cancelRequirement: 'Cancel requirement', cancelQuestion: 'Cancel this requirement? It will no longer be checked.',
        confirmCancel: 'Yes, cancel it', cancelError: 'Could not cancel the requirement.',
        verdictNone: 'The review did not finish',
        resume: 'Continue',
        close: 'Close',
        notYet: 'Not yet',
        blindHint: 'A fresh reviewer compares the project with your original requirements.',
        stopBlind: 'Stop review',
        keep: 'Keep it',
        attention: 'needs attention',
        broken: 'The saved requirements cannot be read',
        brokenHint: 'Nothing was changed or deleted. Repair or remove the file below; this tab then updates by itself.',
        emptySteps: [
          'Write each requirement as a list item (1. …, 2. …).',
          'The agent splits the work into tasks and runs them.',
          'You follow the progress here and confirm what is done.',
        ],
        error: 'No connection to DSH, retrying…',
        open: 'open', 'in-progress': 'in progress', done: 'done', cancelled: 'cancelled',
        running: 'running', failed: 'failed', interrupted: 'interrupted',
        nextWork: 'Next step: continue the work', nextWorkHint: (n) => `Requirements left: ${n}. The agent takes over in this chat.`,
        nextRunning: 'The agent is working', nextRunningHint: 'Progress updates by itself, there is nothing to do.',
        nextReview: 'Everything is done. Next step: have it checked',
        nextPassed: 'Finished and checked', nextPassedHint: 'The last review found no mismatches.',
        nextFailed: 'The review found mismatches', nextFailedHint: 'Read the report below, ask the agent in the chat to fix it, then run the review again.',
        nextNone: 'No active requirements', nextNoneHint: 'All of them are cancelled. Add a new one below.',
        verdictNoneHint: 'This says nothing about your project. Check the model access or limit in DSH and run the review again.',
      },
      de: {
        title: 'Schopfloor', desc: 'Anforderungen, Aufgaben und Stand der Abnahme',
        quickOpen: 'Schopfloor öffnen', working: 'Schopfloor arbeitet',
        progress: (n, m) => `${n} von ${m} erledigt`, percent: (n) => `${n} %`,
        compact: 'Kompakt', detailed: 'Ausführlich', view: 'Ansicht',
        reqs: 'Anforderungen', tasks: 'Aufgaben', active: 'Laufende Aufgaben', none: 'Noch keine Aufgaben. Der Agent legt sie an, sobald er mit der Arbeit beginnt.',
        acceptance: 'Blindabnahme', noAcceptance: 'Noch nicht geprüft. Wenn alles erledigt ist, vergleicht ein unabhängiger Prüfer das Projekt mit Ihren Anforderungen.',
        evidence: 'Dateiprüfung',
        evidencePass: 'Bestanden', evidenceFail: 'Nicht bestanden',
        verdictPass: 'Alles stimmt überein', verdictFail: 'Abweichungen gefunden',
        attempts: (n) => `Versuche: ${n}`,
        connecting: 'Wird geladen…', emptyTitle: 'Noch keine Anforderungen',
        empty: 'Fügen Sie Ihre Anforderungen als Liste ein oder beschreiben Sie sie dem Agenten im Chat.',
        start: 'Schopfloor starten', starting: 'Schopfloor wird gestartet…',
        startHint: 'Sendet /schopfloor in diesen Chat.',
        startError: 'Schopfloor konnte nicht gestartet werden. Öffnen Sie einen Chat und versuchen Sie es erneut.',
        pastePlaceholder: 'Nummerierte Liste der Anforderungen einfügen (1. …, 2. …)…',
        parse: 'Liste erstellen', parsing: 'Wird erstellt…',
        parseError: 'Die Liste konnte nicht erstellt werden.',
        addRequirement: '+ Anforderung hinzufügen',
        addPlaceholder: 'Neue Anforderung, z. B. 14. Bericht als Markdown exportieren.',
        add: 'Hinzufügen', adding: 'Wird hinzugefügt…',
        addError: 'Die Anforderung konnte nicht hinzugefügt werden.',
        confirmDone: 'Als erledigt markieren',
        confirmDoneQuestion: 'Diese Anforderung als erledigt markieren?',
        confirm: 'Bestätigen',
        doneError: 'Die Anforderung konnte nicht als erledigt markiert werden.',
        blind: 'Blindabnahme', blinding: 'Ein unabhängiger Prüfer untersucht das Projekt…',
        blindError: 'Die Blindabnahme konnte nicht ausgeführt werden.',
        cancelRequirement: 'Anforderung streichen', cancelQuestion: 'Diese Anforderung streichen? Sie wird dann nicht mehr geprüft.',
        confirmCancel: 'Ja, streichen', cancelError: 'Die Anforderung konnte nicht gestrichen werden.',
        verdictNone: 'Die Prüfung wurde nicht abgeschlossen',
        resume: 'Fortsetzen',
        close: 'Schließen',
        notYet: 'Noch nicht',
        blindHint: 'Ein unabhängiger Prüfer vergleicht das Projekt mit Ihren ursprünglichen Anforderungen.',
        stopBlind: 'Prüfung stoppen',
        keep: 'Behalten',
        attention: 'braucht Aufmerksamkeit',
        broken: 'Die gespeicherten Anforderungen können nicht gelesen werden',
        brokenHint: 'Es wurde nichts geändert oder gelöscht. Reparieren oder entfernen Sie die unten genannte Datei; dieser Tab aktualisiert sich dann von selbst.',
        emptySteps: [
          'Schreiben Sie jede Anforderung als eigenen Listenpunkt (1. …, 2. …).',
          'Der Agent teilt die Arbeit in Aufgaben auf und führt sie aus.',
          'Hier verfolgen Sie den Fortschritt und bestätigen, was erledigt ist.',
        ],
        error: 'Keine Verbindung zu DSH, neuer Versuch…',
        open: 'offen', 'in-progress': 'in Arbeit', done: 'erledigt', cancelled: 'gestrichen',
        running: 'läuft', failed: 'fehlgeschlagen', interrupted: 'unterbrochen',
        nextWork: 'Nächster Schritt: Arbeit fortsetzen', nextWorkHint: (n) => `Noch offene Anforderungen: ${n}. Der Agent macht in diesem Chat weiter.`,
        nextRunning: 'Der Agent arbeitet', nextRunningHint: 'Der Fortschritt aktualisiert sich von selbst, Sie müssen nichts tun.',
        nextReview: 'Alles erledigt. Nächster Schritt: prüfen lassen',
        nextPassed: 'Fertig und geprüft', nextPassedHint: 'Die letzte Prüfung hat keine Abweichungen gefunden.',
        nextFailed: 'Die Prüfung hat Abweichungen gefunden', nextFailedHint: 'Lesen Sie den Bericht unten, lassen Sie den Agenten im Chat nachbessern und starten Sie die Prüfung erneut.',
        nextNone: 'Keine aktiven Anforderungen', nextNoneHint: 'Alle sind gestrichen. Fügen Sie unten eine neue hinzu.',
        verdictNoneHint: 'Das sagt nichts über Ihr Projekt aus. Prüfen Sie in DSH den Modellzugang oder das Limit und starten Sie die Prüfung erneut.',
      },
      zh: {
        title: 'Schopfloor', desc: '需求、任务与验收进度',
        quickOpen: '打开 Schopfloor', working: 'Schopfloor 正在运行',
        progress: (n, m) => `已完成 ${n}/${m}`, percent: (n) => `${n}%`,
        compact: '紧凑', detailed: '详细', view: '视图',
        reqs: '需求', tasks: '任务', active: '进行中的任务', none: '暂无任务。代理开始工作后会创建任务。',
        acceptance: '盲验收', noAcceptance: '尚未验收。全部完成后，全新的审查者会将项目与您的需求进行对比。',
        evidence: '文件检查',
        evidencePass: '通过', evidenceFail: '失败',
        verdictPass: '全部符合', verdictFail: '发现差异',
        attempts: (n) => `${n} 次尝试`,
        connecting: '加载中…', emptyTitle: '暂无需求',
        empty: '以列表形式粘贴需求，或在对话中向代理描述。',
        start: '启动 Schopfloor', starting: '正在启动 Schopfloor…',
        startHint: '在当前对话发送 /schopfloor。',
        startError: '无法启动 Schopfloor，请打开对话后重试。',
        pastePlaceholder: '粘贴编号需求列表（1. …，2. …）…',
        parse: '创建列表', parsing: '创建中…',
        parseError: '无法创建列表。',
        addRequirement: '+ 添加需求',
        addPlaceholder: '新需求，例如：14. 将报告导出为 Markdown。',
        add: '添加', adding: '添加中…',
        addError: '无法添加需求。',
        confirmDone: '确认完成',
        confirmDoneQuestion: '将此需求标记为已完成？',
        confirm: '确认',
        doneError: '无法将需求标记为已完成。',
        blind: '盲验收', blinding: '独立审查者正在检查项目…',
        blindError: '无法运行盲验收。',
        cancelRequirement: '取消需求', cancelQuestion: '取消此需求？之后将不再检查它。',
        confirmCancel: '确认取消', cancelError: '无法取消该需求。',
        verdictNone: '验收未完成',
        resume: '继续',
        close: '关闭',
        notYet: '尚未',
        blindHint: '由全新的审查者将项目与原始需求进行对比。',
        stopBlind: '停止验收',
        keep: '保留',
        attention: '需要处理',
        broken: '无法读取已保存的需求',
        brokenHint: '没有更改或删除任何内容。请修复或移除下面的文件，此标签页会自动更新。',
        emptySteps: [
          '将每条需求写成列表项（1. …，2. …）。',
          '代理会把工作拆分为任务并执行。',
          '您在此查看进度并确认已完成的内容。',
        ],
        error: '与 DSH 的连接中断，正在重试…',
        open: '待办', 'in-progress': '进行中', done: '已完成', cancelled: '已取消',
        running: '运行中', failed: '失败', interrupted: '已中断',
        nextWork: '下一步：继续工作', nextWorkHint: (n) => `剩余需求：${n}。代理会在当前对话中继续。`,
        nextRunning: '代理正在工作', nextRunningHint: '进度会自动更新，无需操作。',
        nextReview: '全部完成。下一步：进行验收',
        nextPassed: '已完成并通过验收', nextPassedHint: '最近一次验收未发现差异。',
        nextFailed: '验收发现差异', nextFailedHint: '请阅读下方报告，在对话中让代理修复，然后重新验收。',
        nextNone: '没有有效需求', nextNoneHint: '所有需求均已取消。请在下方添加新需求。',
        verdictNoneHint: '这并不代表项目有问题。请在 DSH 中检查模型访问权限或额度，然后重新验收。',
      },
      ru: {
        title: 'Schopfloor', desc: 'Требования, задачи и ход приёмки',
        quickOpen: 'Открыть Schopfloor', working: 'Schopfloor работает',
        progress: (n, m) => `Готово ${n} из ${m}`, percent: (n) => `${n}%`,
        compact: 'Компактно', detailed: 'Подробно', view: 'Вид',
        reqs: 'Требования', tasks: 'Задачи', active: 'Активные задачи', none: 'Задач пока нет. Агент создаст их, когда начнёт работу.',
        acceptance: 'Слепая приёмка', noAcceptance: 'Приёмки ещё не было. Когда всё будет готово, новый проверяющий сравнит проект с вашими требованиями.',
        evidence: 'Проверка файлов',
        evidencePass: 'Пройдена', evidenceFail: 'Не пройдена',
        verdictPass: 'Всё сошлось', verdictFail: 'Есть расхождения',
        attempts: (n) => `попыток: ${n}`,
        connecting: 'Загрузка…', emptyTitle: 'Требований пока нет',
        empty: 'Вставьте требования списком или опишите их агенту в чате.',
        start: 'Запустить Schopfloor', starting: 'Запуск Schopfloor…',
        startHint: 'Отправляет /schopfloor в этот чат.',
        startError: 'Не удалось запустить Schopfloor. Откройте чат и попробуйте снова.',
        pastePlaceholder: 'Вставьте нумерованный список требований (1. …, 2. …)…',
        parse: 'Создать список', parsing: 'Создание…',
        parseError: 'Не удалось создать список.',
        addRequirement: '+ Добавить требование',
        addPlaceholder: 'Новое требование, например: 14. Добавить экспорт отчёта в Markdown.',
        add: 'Добавить', adding: 'Добавление…',
        addError: 'Не удалось добавить требование.',
        confirmDone: 'Отметить готовым',
        confirmDoneQuestion: 'Отметить требование как выполненное?',
        confirm: 'Подтвердить',
        doneError: 'Не удалось отметить требование как выполненное.',
        blind: 'Слепая приёмка', blinding: 'Независимый проверяющий изучает проект…',
        blindError: 'Не удалось запустить слепую приёмку.',
        cancelRequirement: 'Снять требование', cancelQuestion: 'Снять это требование? Его больше не будут проверять.',
        confirmCancel: 'Да, снять', cancelError: 'Не удалось отменить требование.',
        verdictNone: 'Проверка не состоялась',
        resume: 'Продолжить',
        close: 'Закрыть',
        notYet: 'Ещё нет',
        blindHint: 'Новый проверяющий сравнит проект с вашими исходными требованиями.',
        stopBlind: 'Остановить приёмку',
        keep: 'Не снимать',
        attention: 'нужно внимание',
        broken: 'Не удаётся прочитать сохранённые требования',
        brokenHint: 'Ничего не изменено и не удалено. Исправьте или уберите файл, указанный ниже, и вкладка обновится сама.',
        emptySteps: [
          'Запишите каждое требование отдельным пунктом (1. …, 2. …).',
          'Агент разобьёт работу на задачи и выполнит их.',
          'Здесь виден ход работы, и здесь вы подтверждаете готовое.',
        ],
        error: 'Нет связи с DSH, повторяю…',
        open: 'открыто', 'in-progress': 'в работе', done: 'готово', cancelled: 'снято',
        running: 'выполняется', failed: 'ошибка', interrupted: 'прервано',
        nextWork: 'Следующий шаг: продолжить работу', nextWorkHint: (n) => `Осталось требований: ${n}. Агент продолжит в этом чате.`,
        nextRunning: 'Агент работает', nextRunningHint: 'Ход работы обновляется сам, делать ничего не нужно.',
        nextReview: 'Всё готово. Следующий шаг: проверить результат',
        nextPassed: 'Готово и проверено', nextPassedHint: 'Последняя приёмка расхождений не нашла.',
        nextFailed: 'Приёмка нашла расхождения', nextFailedHint: 'Прочитайте отчёт ниже, попросите агента в чате исправить и запустите приёмку снова.',
        nextNone: 'Активных требований нет', nextNoneHint: 'Все сняты. Добавьте новое ниже.',
        verdictNoneHint: 'О самом проекте это ничего не говорит. Проверьте в DSH доступ к модели или её лимит и запустите приёмку снова.',
      },
    }

    const STATUS_COLOR = {
      open: 'var(--dsw-alias-label-tertiary)',
      'in-progress': 'var(--dsw-alias-state-business-primary)',
      done: 'var(--dsw-alias-state-success-primary)',
      cancelled: 'var(--dsw-alias-label-tertiary)',
      running: 'var(--dsw-alias-state-business-primary)',
      failed: 'var(--dsw-alias-state-error-primary)',
      attention: 'var(--dsw-alias-state-warn-primary)',
      interrupted: 'var(--dsw-alias-state-warn-primary)',
    }

    // Strokes drawn inside the 16px status circle.
    const STATUS_MARK = {
      'in-progress': 'M8 5v3l2 1.5', done: 'M5 8.2l2 2 4-4.2', cancelled: 'M5.2 8h5.6',
      failed: 'M8 4.8v3.8M8 11v.1', attention: 'M8 4.8v3.8M8 11v.1', interrupted: 'M6.6 5.8v4.4M9.4 5.8v4.4',
    }

    // Colours come from the DSH theme only, so the tab follows light and dark by itself.
    // --c is the accent of a pill, card or icon; tints are mixed from it.
    const CSS = `
.sf-box{box-sizing:border-box;height:100%;overflow:auto;padding:14px 12px 20px;font-size:13px;line-height:1.45;color:var(--dsw-alias-label-primary)}
.sf-box *{box-sizing:border-box}
.sf-muted{color:var(--dsw-alias-label-secondary)}
.sf-small{font-size:12px}
.sf-long{white-space:pre-wrap;overflow-wrap:anywhere}
.sf-num{font-variant-numeric:tabular-nums}
.sf-err{color:var(--dsw-alias-state-error-primary);white-space:pre-wrap;overflow-wrap:anywhere}
.sf-raw{margin-top:8px;padding:8px;border-radius:8px;background:var(--dsw-alias-interactive-bg-hover);font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere}
.sf-mono{font-family:${MONO};font-size:11px}
.sf-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.sf-card{border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-1);padding:12px;margin-top:8px}
.sf-accent{border-color:color-mix(in srgb,var(--c) 40%,transparent);background:color-mix(in srgb,var(--c) 7%,var(--dsw-alias-bg-layer-1))}
.sf-empty{border:1px dashed var(--dsw-alias-border-l4);border-radius:12px;padding:12px;margin-top:8px;color:var(--dsw-alias-label-secondary);text-align:center}
.sf-title{font-size:15px;font-weight:600}
.sf-section{display:flex;align-items:center;gap:8px;margin-top:20px}
.sf-section h3{margin:0;font-size:13px;font-weight:600}
.sf-count{padding:0 7px;border-radius:9px;background:var(--dsw-alias-interactive-bg-active);font-size:11px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.sf-push{margin-left:auto}
.sf-pill{display:inline-flex;align-items:center;gap:5px;max-width:100%;padding:1px 8px;border-radius:10px;font-size:11px;font-weight:500;line-height:18px;background:color-mix(in srgb,var(--c) 14%,transparent);color:color-mix(in srgb,var(--c) 45%,var(--dsw-alias-label-primary))}
.sf-pill::before{content:"";flex:none;width:6px;height:6px;border-radius:50%;background:var(--c)}
.sf-bar{display:flex;gap:2px;height:8px;margin:8px 0 10px;border-radius:4px;overflow:hidden;background:var(--dsw-alias-interactive-bg-active)}
.sf-bar>div{background:var(--c);transition:width .3s}
.sf-btn{font:inherit;font-size:12px;font-weight:500;line-height:18px;padding:5px 12px;border-radius:8px;cursor:pointer;border:1px solid var(--dsw-alias-border-l3);background:transparent;color:var(--dsw-alias-label-primary)}
.sf-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.sf-btn:disabled{opacity:.5;cursor:default}
.sf-primary{border-color:transparent;font-weight:600;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted)}
.sf-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover)}
.sf-danger{border-color:transparent;color:var(--dsw-alias-state-error-primary)}
.sf-danger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger)}
.sf-grow{flex:1 1 auto}
.sf-add{width:100%;margin-top:8px;border-style:dashed;color:var(--dsw-alias-label-secondary)}
.sf-seg{display:inline-flex;padding:2px;border-radius:8px;background:var(--dsw-alias-interactive-bg-hover)}
.sf-seg button{font:inherit;font-size:11px;line-height:16px;padding:2px 8px;border:0;border-radius:6px;cursor:pointer;background:transparent;color:var(--dsw-alias-label-secondary)}
.sf-seg button[aria-pressed=true]{background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font-weight:600;box-shadow:0 0 0 1px var(--dsw-alias-border-l2)}
.sf-item{padding:0;overflow:hidden}
.sf-head{font:inherit;display:flex;gap:10px;align-items:flex-start;width:100%;margin:0;padding:10px 12px;border:0;text-align:left;cursor:pointer;background:transparent;color:inherit}
.sf-head:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sf-head>svg{flex:none;margin-top:1px}
.sf-main{flex:1;min-width:0}
.sf-text{display:block;overflow-wrap:anywhere}
.sf-clamp{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.sf-meta{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:5px;font-size:11px;color:var(--dsw-alias-label-secondary)}
.sf-off{color:var(--dsw-alias-label-secondary)}
.sf-off.sf-cancelled{text-decoration:line-through}
.sf-body{padding:4px 12px 12px 38px}
.sf-body>*+*{margin-top:8px}
.sf-chev{color:var(--dsw-alias-label-tertiary);transition:transform .15s}
.sf-chev.sf-down{transform:rotate(90deg)}
.sf-input{font:inherit;display:block;width:100%;min-height:64px;padding:8px 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);resize:vertical}
.sf-steps{list-style:none;margin:16px 0 0;padding:0}
.sf-steps li{display:flex;gap:10px;margin-top:10px;color:var(--dsw-alias-label-secondary)}
.sf-steps span{flex:none;width:20px;height:20px;border-radius:50%;text-align:center;font-size:11px;font-weight:600;line-height:20px;background:color-mix(in srgb,var(--c) 14%,transparent);color:color-mix(in srgb,var(--c) 60%,var(--dsw-alias-label-primary))}
.sf-btn:focus-visible,.sf-seg button:focus-visible,.sf-input:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.sf-head:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px;border-radius:12px}
.sf-spin{animation:sf-spin 1s linear infinite}
@keyframes sf-spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.sf-spin{animation:none}.sf-bar>div,.sf-chev{transition:none}}
`

    /** 16px status circle: filled for finished states, outlined for the rest, turning while something runs. */
    function statusIcon(status) {
      const color = STATUS_COLOR[status] || STATUS_COLOR.open
      if (status === 'running') {
        return h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', className: 'sf-spin', 'aria-hidden': 'true' },
          h('circle', { cx: 8, cy: 8, r: 6.5, stroke: color, strokeWidth: 2, opacity: 0.25 }),
          h('path', { d: 'M8 1.5A6.5 6.5 0 0 1 14.5 8', stroke: color, strokeWidth: 2, strokeLinecap: 'round' }))
      }
      const filled = status === 'done' || status === 'failed'
      return h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('circle', { cx: 8, cy: 8, r: 6.75, stroke: color, strokeWidth: 1.5, fill: filled ? color : 'none' }),
        STATUS_MARK[status]
          ? h('path', {
            d: STATUS_MARK[status], stroke: filled ? 'var(--dsw-alias-bg-layer-1)' : color,
            strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round',
          })
          : null)
    }

    /** Язык DSH (ctx.locale), иначе язык браузера; по умолчанию en. */
    function dict(locale) {
      let id = ''
      try { id = (locale && locale.getSnapshot().active) || '' } catch { /* без сервиса — язык браузера */ }
      id = String(id || navigator.language || 'en').toLowerCase().slice(0, 2)
      return T[id] || T.en
    }

    function formatTime(value) {
      try { return new Date(value).toLocaleString() } catch { return String(value || '') }
    }

    function formatDuration(ms) {
      if (!Number.isFinite(ms) || ms < 0) return ''
      const total = Math.floor(ms / 1000)
      const minutes = Math.floor(total / 60)
      const seconds = total % 60
      if (minutes === 0) return `${seconds}s`
      return `${minutes}m ${String(seconds).padStart(2, '0')}s`
    }

    function startedAt(task) {
      const raw = task && task.attempts && task.attempts.length ? task.attempts[0].at : task && task.createdAt
      const value = Date.parse(raw || '')
      return Number.isFinite(value) ? value : undefined
    }

    /** 'pass', 'fail' (mismatches reported) or 'none' (the review itself did not finish). */
    function verdictOf(acceptance) {
      const text = String(acceptance.report || '').trim()
      const attempts = acceptance.attempts || []
      const last = attempts[attempts.length - 1]
      if (acceptance.evidence && !acceptance.evidence.ok) return 'fail'
      if ((last && last.classification !== 'ok') || /^(Acceptance review failed|No output returned)/.test(text)) return 'none'
      return /^\W*no mismatches(?: (?:were )?found)?\W*$/i.test(text) ? 'pass' : 'fail'
    }

    /** The failed or interrupted task that leaves an in-progress requirement with nobody working on it. */
    function stuckTask(requirement, tasks) {
      if (requirement.status !== 'in-progress') return undefined
      const own = tasks.filter((x) => x.requirementIds.includes(requirement.id))
      if (own.some((x) => x.status === 'running')) return undefined
      const last = own[own.length - 1]
      return last && last.status !== 'done' ? last : undefined
    }

    const channels = new Map()

    function emitChannel(channel, snap) {
      channel.snap = snap
      for (const listener of Array.from(channel.listeners)) {
        try { listener(snap) } catch { /* keep other subscribers alive */ }
      }
    }

    function startChannel(channel, session) {
      if (channel.started) return
      channel.started = true
      const url = STREAM_PATH + (session ? '?session=' + encodeURIComponent(session) : '')
      // `problem` is the server's reason (a damaged state file); without it the connection itself failed.
      const fail = (problem = '') => {
        if (channel.stopped || (channel.snap.error && channel.snap.problem === problem)) return
        emitChannel(channel, { ...channel.snap, error: true, problem, loaded: true })
      }
      const receive = (text) => {
        if (channel.stopped) return
        let body
        try { body = JSON.parse(text) } catch { fail(); return }
        if (!body || body.ok !== true) { fail(String((body && body.error && body.error.message) || '')); return }
        const value = body.value || {}
        emitChannel(channel, {
          root: value.root == null ? null : value.root, state: value.state || undefined,
          acceptanceRunning: value.acceptanceRunning === true, error: false, loaded: true,
        })
      }
      const transport = typeof globalThis !== 'undefined' && globalThis.__DSH_TRANSPORT__
        && typeof globalThis.__DSH_TRANSPORT__.fetch === 'function' ? globalThis.__DSH_TRANSPORT__.fetch.bind(globalThis.__DSH_TRANSPORT__) : undefined
      if (transport) {
        const connect = async () => {
          while (!channel.stopped) {
            channel.abort = typeof AbortController !== 'undefined' ? new AbortController() : undefined
            try {
              const res = await transport(url, {
                method: 'GET', cache: 'no-store', headers: { accept: 'text/event-stream' }, signal: channel.abort && channel.abort.signal,
              })
              if (!res || !res.ok || !res.body || !res.body.getReader) throw new Error('stream unavailable')
              const reader = res.body.getReader()
              const decoder = new TextDecoder()
              let buffer = ''
              for (;;) {
                const chunk = await reader.read()
                if (channel.stopped) return
                if (chunk.done) break
                buffer += decoder.decode(chunk.value, { stream: true })
                let sep
                while ((sep = buffer.indexOf('\n\n')) >= 0) {
                  const frame = buffer.slice(0, sep)
                  buffer = buffer.slice(sep + 2)
                  for (const line of frame.split('\n')) {
                    if (line.startsWith('data:')) receive(line.slice(5).trim())
                  }
                }
              }
            } catch {
              if (channel.stopped) return
              fail()
            }
            if (channel.stopped) return
            await new Promise((resolve) => { channel.retryTimer = setTimeout(resolve, 1500) })
          }
        }
        void connect()
      } else if (typeof EventSource !== 'undefined') {
        channel.source = new EventSource(url)
        channel.source.onmessage = (event) => receive(event.data)
        channel.source.onerror = () => fail()
      } else {
        fail()
      }
    }

    function subscribeChannel(session, listener) {
      let channel = channels.get(session)
      if (!channel) {
        channel = {
          snap: { root: null, state: undefined, error: false, loaded: false },
          listeners: new Set(), started: false, stopped: false,
          source: undefined, abort: undefined, retryTimer: undefined,
        }
        channels.set(session, channel)
      }
      channel.listeners.add(listener)
      if (channel.snap.loaded) listener(channel.snap)
      startChannel(channel, session)
      return () => {
        channel.listeners.delete(listener)
        if (channel.listeners.size === 0) {
          channel.stopped = true
          if (channel.abort) channel.abort.abort()
          if (channel.source) channel.source.close()
          if (channel.retryTimer) clearTimeout(channel.retryTimer)
          if (channels.get(session) === channel) channels.delete(session)
        }
      }
    }

    function Panel(props) {
      const { locale, session, onStart, onInit, onAddRequirement, onDone, onBlind, onStopBlind, onCancel } = props
      const [snap, setSnap] = React.useState({ root: null, state: undefined, error: false, loaded: false })
      const [mode, setMode] = React.useState('compact')
      const [expanded, setExpanded] = React.useState({})
      const [now, setNow] = React.useState(Date.now())
      const [initText, setInitText] = React.useState('')
      const [addingOpen, setAddingOpen] = React.useState(false)
      const [addText, setAddText] = React.useState('')
      // One question at a time: { id, action: 'done' | 'cancel' }.
      const [asking, setAsking] = React.useState(null)
      const [busy, setBusy] = React.useState({})
      const [actionError, setActionError] = React.useState('')
      const [, bump] = React.useReducer((n) => n + 1, 0)

      React.useEffect(() => subscribeChannel(session, setSnap), [session])

      React.useEffect(() => {
        try { return locale && locale.subscribe ? locale.subscribe(bump) : undefined } catch { return undefined }
      }, [locale])

      const st = snap.state
      const anyRunning = Boolean(st && (st.tasks || []).some((x) => x.status === 'running'))
      React.useEffect(() => {
        if (!anyRunning) return undefined
        let timer
        const tick = () => {
          setNow(Date.now())
          timer = setTimeout(tick, 1000)
        }
        timer = setTimeout(tick, 1000)
        return () => clearTimeout(timer)
      }, [anyRunning])

      const t = dict(locale)
      const accent = (color) => ({ '--c': color })
      const blue = STATUS_COLOR.running
      const frame = (...children) => h('div', { className: 'sf-box' },
        h('style', { dangerouslySetInnerHTML: { __html: CSS } }), ...children)
      const pill = (key, label, color) => h('span', { key, className: 'sf-pill', style: accent(color) }, label)

      const button = (key, label, onClick, options = {}) => h('button', {
        key, type: 'button', disabled: Boolean(options.disabled), title: options.title, onClick,
        'aria-expanded': options.expanded, className: 'sf-btn' + (options.kind ? ' ' + options.kind : ''),
      }, label)

      /** Runs one user action: blocks a second click and shows its error; resolves to true on success. */
      const act = async (key, run, fallback) => {
        if (busy[key]) return false
        setBusy((previous) => ({ ...previous, [key]: true }))
        setActionError('')
        try {
          await run()
          return true
        } catch (error) {
          // Stopping a review also rejects the request that started it; that is not a failure.
          if (!(error && error.code === 'ACCEPTANCE_STOPPED')) {
            setActionError(String((error && error.message) || fallback))
          }
          return false
        } finally {
          setBusy((previous) => ({ ...previous, [key]: false }))
        }
      }
      const parseRequirements = async () => {
        if (await act('init', () => onInit(session, initText), t.parseError)) setInitText('')
      }
      const addRequirement = async () => {
        if (await act('add', () => onAddRequirement(session, addText), t.addError)) {
          setAddText('')
          setAddingOpen(false)
        }
      }
      const decide = async (id, action) => {
        const [run, fallback] = action === 'done' ? [onDone, t.doneError] : [onCancel, t.cancelError]
        if (await act('decide', () => run(session, id), fallback)) setAsking(null)
      }
      const startSkill = () => act('start', async () => {
        // The reasons are internal; tell the user what to do instead.
        try { await onStart(session) } catch { throw new Error(t.startError) }
      }, t.startError)

      const errorNote = actionError ? h('div', { role: 'alert', className: 'sf-err sf-small', style: { marginTop: 8 } }, actionError) : null
      const connectionNote = snap.error
        ? h('div', { role: 'status', className: 'sf-card sf-accent', style: { ...accent(STATUS_COLOR.failed), margin: '0 0 12px' } },
          h('div', { style: { fontWeight: 600 } }, snap.problem ? t.broken : t.error),
          snap.problem ? h('div', { className: 'sf-muted', style: { marginTop: 4 } }, t.brokenHint) : null,
          snap.problem ? h('div', { className: 'sf-raw sf-mono' }, snap.problem) : null)
        : null

      if (!st) {
        // Never offer an empty form while the saved requirements merely cannot be read.
        if (snap.error || !snap.loaded) return frame(connectionNote || h('div', { className: 'sf-muted' }, t.connecting))
        return frame(
          h('div', { className: 'sf-title' }, t.emptyTitle),
          h('div', { className: 'sf-muted', style: { marginTop: 4 } }, t.empty),
          onInit
            ? h('div', { style: { marginTop: 12 } },
              h('textarea', {
                className: 'sf-input', style: { minHeight: 120 },
                value: initText, placeholder: t.pastePlaceholder, 'aria-label': t.reqs,
                onChange: (event) => setInitText(event.target.value),
              }),
              h('div', { className: 'sf-row', style: { marginTop: 8 } },
                button('parse', busy.init ? t.parsing : t.parse, parseRequirements, { disabled: busy.init || !initText.trim(), kind: 'sf-primary sf-grow' }),
                onStart ? button('start', busy.start ? t.starting : t.start, startSkill, { disabled: busy.start, title: t.startHint, kind: 'sf-grow' }) : null))
            : null,
          errorNote,
          h('ol', { className: 'sf-steps' },
            t.emptySteps.map((step, index) => h('li', { key: index },
              h('span', { 'aria-hidden': 'true', style: accent(blue) }, index + 1), h('div', null, step)))))
      }

      const reqs = st.requirements || []
      const tasks = st.tasks || []
      const count = (status) => reqs.filter((r) => r.status === status).length
      const done = count('done')
      const total = reqs.length - count('cancelled')
      const pct = total ? Math.round((done / total) * 100) : 0
      const allDone = total > 0 && done === total
      const reviewing = Boolean(busy.blind || snap.acceptanceRunning)
      const report = st.acceptance
      const verdict = report ? verdictOf(report) : undefined
      // A review older than the last requirement change says nothing about the current state.
      const fresh = report && !reqs.some((r) => r.updatedAt > report.at) ? verdict : undefined
      const isOpen = (id) => (id in expanded ? expanded[id] : mode === 'detailed')
      const toggle = (id) => setExpanded((previous) => ({ ...previous, [id]: !isOpen(id) }))
      const itemHead = (id, status, open, title, label, extra) => h('button', {
        type: 'button', 'aria-expanded': open, onClick: () => toggle(id), className: 'sf-head',
      },
      statusIcon(status),
      h('span', { className: 'sf-main' },
        h('span', {
          className: 'sf-text' + (open ? ' sf-long' : ' sf-clamp')
            + (status === 'done' || status === 'cancelled' ? ` sf-off sf-${status}` : ''),
        }, title),
        h('span', { className: 'sf-meta' },
          h('span', { className: 'sf-num' }, id), pill('status', label, STATUS_COLOR[status] || STATUS_COLOR.open),
          extra ? h('span', { className: 'sf-num' }, extra) : null)),
      h('svg', {
        width: 12, height: 12, viewBox: '0 0 12 12', fill: 'none', 'aria-hidden': 'true',
        className: 'sf-chev' + (open ? ' sf-down' : ''), style: { marginTop: 3 },
      }, h('path', { d: 'M4.5 2.5L8 6l-3.5 3.5', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' })))
      const section = (title, amount, extra) => h('div', { className: 'sf-section' },
        h('h3', null, title), amount ? h('span', { className: 'sf-count' }, amount) : null, extra)

      const elapsedOf = (task) => {
        const started = startedAt(task)
        return task.status === 'running' && started !== undefined ? formatDuration(now - started) : ''
      }

      const progress = h('div', null,
        h('div', { className: 'sf-row' },
          h('span', { className: 'sf-title sf-num' }, t.progress(done, total)),
          h('span', { className: 'sf-muted sf-num sf-push' }, t.percent(pct))),
        h('div', {
          role: 'progressbar', 'aria-label': t.reqs, 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100, className: 'sf-bar',
        }, ['done', 'in-progress'].map((status) => (count(status)
          ? h('div', { key: status, style: { ...accent(STATUS_COLOR[status]), width: (count(status) / total) * 100 + '%' } })
          : null))),
        h('div', { className: 'sf-row', style: { gap: 6 } },
          ['done', 'in-progress', 'open', 'cancelled'].map((status) => (count(status)
            ? pill(status, `${t[status]}: ${count(status)}`, STATUS_COLOR[status]) : null))))

      // One card answers "what is happening and what do I do now"; its main button is the next step.
      const next = reviewing ? { icon: 'running', title: t.blinding, hint: t.blindHint }
        : anyRunning ? { icon: 'running', title: t.nextRunning, hint: t.nextRunningHint }
          : total === 0 ? { icon: 'open', title: t.nextNone, hint: t.nextNoneHint }
            : !allDone ? { icon: 'in-progress', title: t.nextWork, hint: t.nextWorkHint(total - done), main: 'start' }
              : fresh === 'pass' ? { icon: 'done', title: t.nextPassed, hint: t.nextPassedHint }
                : fresh === 'fail' ? { icon: 'failed', title: t.nextFailed, hint: t.nextFailedHint, main: 'blind' }
                  : { icon: 'in-progress', title: t.nextReview, hint: t.blindHint, main: 'blind' }
      const kind = (name) => (next.main === name ? 'sf-primary sf-grow' : 'sf-grow')
      const startButton = onStart
        ? button('start', busy.start ? t.starting : t.resume, startSkill, { disabled: busy.start, title: t.startHint, kind: kind('start') })
        : null
      const blindButton = !onBlind ? null
        : reviewing && onStopBlind
          ? button('blind', t.stopBlind, () => act('stop', () => onStopBlind(session), t.blindError), { disabled: busy.stop, kind: 'sf-grow' })
          : button('blind', t.blind, () => act('blind', () => onBlind(session), t.blindError), {
            disabled: reviewing, title: t.blindHint, kind: kind('blind'),
          })
      const nextCard = h('div', { className: 'sf-card sf-accent', style: { ...accent(STATUS_COLOR[next.icon]), marginTop: 14 } },
        h('div', { role: 'status', style: { display: 'flex', gap: 10 } },
          h('span', { style: { flex: 'none', height: 16, marginTop: 1 } }, statusIcon(next.icon)),
          h('div', { style: { minWidth: 0 } },
            h('div', { style: { fontWeight: 600 } }, next.title),
            h('div', { className: 'sf-muted sf-small', style: { marginTop: 2 } }, next.hint))),
        anyRunning
          ? h('div', { 'aria-label': t.active, role: 'group', style: { margin: '8px 0 0 26px' } },
            tasks.filter((x) => x.status === 'running').map((x) => h('div', { key: x.id, className: 'sf-small', style: { display: 'flex', gap: 8, marginTop: 4 } },
              h('span', { style: { flex: 1, minWidth: 0, overflowWrap: 'anywhere' } }, x.title),
              h('span', { className: 'sf-muted sf-num' }, elapsedOf(x)))))
          : null,
        h('div', { className: 'sf-row', style: { marginTop: 12 } }, allDone ? [blindButton, startButton] : [startButton, blindButton]),
        errorNote)

      const viewSwitch = h('div', { className: 'sf-seg sf-push', role: 'group', 'aria-label': t.view },
        ['compact', 'detailed'].map((key) => h('button', {
          key, type: 'button', 'aria-pressed': mode === key, onClick: () => { setMode(key); setExpanded({}) },
        }, t[key])))

      const addForm = !onAddRequirement ? null
        : addingOpen
          ? h('div', { className: 'sf-card' },
            h('textarea', {
              className: 'sf-input', value: addText, placeholder: t.addPlaceholder, 'aria-label': t.addRequirement,
              onChange: (event) => setAddText(event.target.value),
            }),
            h('div', { className: 'sf-row', style: { marginTop: 8 } },
              button('save', busy.add ? t.adding : t.add, addRequirement, { disabled: busy.add || !addText.trim(), kind: 'sf-primary' }),
              button('close', t.close, () => { setAddingOpen(false); setAddText('') })))
          : button('add', t.addRequirement, () => setAddingOpen(true), { expanded: false, kind: 'sf-add' })

      const requirementRows = reqs.map((r) => {
        const open = isOpen(r.id)
        const stuck = stuckTask(r, tasks)
        const status = stuck ? 'attention' : r.status
        const label = stuck ? `${t.attention}: ${stuck.id} ${t[stuck.status]}` : t[r.status] || r.status
        const editable = r.status !== 'done' && r.status !== 'cancelled'
        const question = asking && asking.id === r.id ? asking.action : undefined
        const actions = !open || !editable ? null
          : question
            ? h('div', null,
              h('div', { style: { fontWeight: 600 } }, question === 'done' ? t.confirmDoneQuestion : t.cancelQuestion),
              h('div', { className: 'sf-row', style: { marginTop: 8 } },
                button('yes', question === 'done' ? t.confirm : t.confirmCancel, () => decide(r.id, question), { disabled: busy.decide, kind: 'sf-primary' }),
                button('no', question === 'done' ? t.notYet : t.keep, () => setAsking(null))))
            : h('div', { className: 'sf-row' },
              onDone ? button('done', t.confirmDone, () => setAsking({ id: r.id, action: 'done' })) : null,
              onCancel ? button('cancel', t.cancelRequirement, () => setAsking({ id: r.id, action: 'cancel' }), { kind: 'sf-danger' }) : null)
        return h('div', { key: r.id, className: 'sf-card sf-item' },
          itemHead(r.id, status, open, r.text, label),
          open && (r.note || actions)
            ? h('div', { className: 'sf-body' }, r.note ? h('div', { className: 'sf-muted sf-long' }, r.note) : null, actions)
            : null)
      })

      const taskRows = tasks.map((x) => {
        const open = isOpen(x.id)
        const meta = [elapsedOf(x), x.requirementIds.join(', ')].filter(Boolean).join(' · ')
        return h('div', { key: x.id, className: 'sf-card sf-item' },
          itemHead(x.id, x.status, open, x.title, t[x.status] || x.status, meta),
          x.error || open
            ? h('div', { className: 'sf-body sf-small' },
              x.error ? h('div', { className: 'sf-err' + (open ? '' : ' sf-clamp') }, x.error) : null,
              open ? h('div', { className: 'sf-muted sf-long' }, x.description) : null,
              open && x.summary ? h('div', { className: 'sf-raw' }, x.summary) : null,
              open && x.attempts && x.attempts.length ? h('div', { className: 'sf-muted' }, t.attempts(x.attempts.length)) : null)
            : null)
      })

      const verdictStatus = { pass: 'done', fail: 'failed', none: 'interrupted' }[verdict]
      const acceptance = report
        ? h('div', { className: 'sf-card sf-accent', style: accent(STATUS_COLOR[verdictStatus]) },
          h('div', { style: { display: 'flex', gap: 10 } },
            h('span', { style: { flex: 'none', height: 16, marginTop: 1 } }, statusIcon(verdictStatus)),
            h('div', { style: { minWidth: 0 } },
              h('div', { style: { fontWeight: 600 } }, verdict === 'pass' ? t.verdictPass : verdict === 'fail' ? t.verdictFail : t.verdictNone),
              h('div', { className: 'sf-muted sf-small' }, formatTime(report.at)))),
          verdict === 'none' ? h('div', { className: 'sf-small', style: { marginTop: 8 } }, t.verdictNoneHint) : null,
          verdict === 'pass' ? null : h('div', { className: 'sf-raw' }, report.report),
          report.evidence
            // The failures themselves are already part of the report text above.
            ? h('div', { className: 'sf-row sf-small', style: { marginTop: 8 } }, h('span', { className: 'sf-muted' }, t.evidence),
              pill('evidence', report.evidence.ok ? t.evidencePass : t.evidenceFail, report.evidence.ok ? STATUS_COLOR.done : STATUS_COLOR.failed))
            : null)
        : h('div', { className: 'sf-empty' }, t.noAcceptance)

      return frame(
        connectionNote,
        progress,
        nextCard,
        section(t.reqs, reqs.length, viewSwitch),
        requirementRows,
        addForm,
        section(t.tasks, tasks.length),
        taskRows.length ? taskRows : h('div', { className: 'sf-empty' }, t.none),
        section(t.acceptance),
        acceptance)
    }

    return {
      inject: ['slots', 'sessions'],
      apply(ctx) {
        let locale
        try { locale = ctx.locale } catch { locale = undefined }
        const post = async (path, payload) => {
          const transport = typeof globalThis !== 'undefined' && globalThis.__DSH_TRANSPORT__
            && typeof globalThis.__DSH_TRANSPORT__.fetch === 'function'
            ? globalThis.__DSH_TRANSPORT__.fetch.bind(globalThis.__DSH_TRANSPORT__)
            : (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined)
          if (!transport) throw new Error('No transport')
          const res = await transport(path, {
            method: 'POST', cache: 'no-store',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify(payload),
          })
          if (!res) throw new Error('Request failed')
          let data
          try { data = await res.json() } catch { data = undefined }
          if (!res.ok || !data || data.ok !== true) {
            const error = data && data.error
            throw Object.assign(new Error(error && error.message ? String(error.message) : 'Request failed'), { code: error && error.code })
          }
          return data.value
        }
        const startSkill = async (sessionId) => {
          if (!sessionId) throw new Error('No session')
          const sessions = (() => { try { return ctx.sessions } catch { return undefined } })()
          const binding = sessions && typeof sessions.binding === 'function' ? sessions.binding(sessionId) : undefined
          const live = binding && binding.session
          if (!live || typeof live.prompt !== 'function') throw new Error('Session is not ready')
          const result = await live.prompt([{ type: 'text', text: '/schopfloor' }], 'queue')
          if (!result || result.ok !== true) throw new Error('Prompt rejected')
        }
        const initManifest = async (sessionId, text) => {
          if (!sessionId) throw new Error('No session')
          await post('/guardian/api/init', { session: sessionId, text })
        }
        const addRequirement = async (sessionId, text) => {
          if (!sessionId) throw new Error('No session')
          await post('/guardian/api/requirement', { session: sessionId, text })
        }
        const confirmDone = async (sessionId, id) => {
          if (!sessionId) throw new Error('No session')
          await post('/guardian/api/requirement-done', { session: sessionId, id })
        }
        const runBlindAcceptance = async (sessionId) => {
          if (!sessionId) throw new Error('No session')
          await post('/guardian/api/blind-accept', { session: sessionId })
        }
        const stopBlindAcceptance = async (sessionId) => {
          if (!sessionId) throw new Error('No session')
          await post('/guardian/api/blind-accept-stop', { session: sessionId })
        }
        const cancelRequirement = async (sessionId, id) => {
          if (!sessionId) throw new Error('No session')
          await post('/guardian/api/requirement-cancel', { session: sessionId, id })
        }
        let sidebarRight
        ctx.inject(['sidebarRight'], (inj) => {
          if (inj && typeof inj.get === 'function') {
            try { sidebarRight = inj.get('sidebarRight') } catch { sidebarRight = undefined }
          }
          if (!sidebarRight) {
            try { sidebarRight = ctx.sidebarRight } catch { sidebarRight = undefined }
          }
          return () => { sidebarRight = undefined }
        })
        const getSidebar = () => {
          if (sidebarRight) return sidebarRight
          try { return ctx.sidebarRight } catch { return undefined }
        }
        const tabsInSession = (sessionId) => {
          try {
            const sidebar = getSidebar()
            if (!sidebar || typeof sidebar.tabsIn !== 'function') return []
            const tabs = sidebar.tabsIn(sessionId)
            return Array.isArray(tabs) ? tabs : []
          } catch { return [] }
        }
        const hasSchopfloorTab = (sessionId) => tabsInSession(sessionId).some((tab) => tab && tab.kind === 'schopfloor')
        const openSchopfloor = (sessionId) => {
          if (!sessionId) return false
          try {
            const sidebar = getSidebar()
            if (!sidebar) return false
            const existing = tabsInSession(sessionId).find((tab) => tab && tab.kind === 'schopfloor')
            if (existing) {
              if (typeof sidebar.focus === 'function' && existing.id !== undefined) sidebar.focus(existing.id)
              return true
            }
            if (typeof sidebar.openTabIn === 'function') {
              sidebar.openTabIn(sessionId, 'schopfloor')
              return true
            }
            if (typeof sidebar.openTab === 'function') {
              sidebar.openTab('schopfloor')
              return true
            }
            return false
          } catch { return false }
        }
        const autoOpened = new Set()
        const autoOpen = (sessionId) => {
          if (!sessionId || autoOpened.has(sessionId)) return
          if (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
            && !window.matchMedia('(width > 768px)').matches) return
          let attempt = 0
          let opened = false
          const tryOpen = () => {
            if (autoOpened.has(sessionId)) return
            if (hasSchopfloorTab(sessionId)) { autoOpened.add(sessionId); return }
            if (!opened) { openSchopfloor(sessionId); opened = true }
            if (hasSchopfloorTab(sessionId)) { autoOpened.add(sessionId); return }
            attempt += 1
            if (attempt < 5) setTimeout(tryOpen, 200)
          }
          tryOpen()
        }
        const SchopfloorHeaderAction = (props) => {
          const sessionId = props && props.sessionId
          const [snap, setSnap] = React.useState({ root: null, state: undefined, error: false, loaded: false })
          const [, bump] = React.useReducer((n) => n + 1, 0)
          React.useEffect(() => (sessionId ? subscribeChannel(sessionId, setSnap) : undefined), [sessionId])
          React.useEffect(() => {
            try { return locale && typeof locale.subscribe === 'function' ? locale.subscribe(bump) : undefined } catch { return undefined }
          }, [locale])
          const t = dict(locale)
          const st = snap.state
          const active = Boolean(snap.acceptanceRunning || (st && (st.tasks || []).some((x) => x.status === 'running')))
          // Only chats with unfinished requirements open the tab by themselves.
          const unfinished = Boolean(st && (st.requirements || []).some((x) => x.status === 'open' || x.status === 'in-progress'))
          React.useEffect(() => { if (sessionId && unfinished) autoOpen(sessionId) }, [sessionId, unfinished])
          const title = active ? t.working : t.quickOpen
          return h('button', {
            type: 'button', title, 'aria-label': title,
            onClick: () => { openSchopfloor(sessionId) },
            style: {
              display: 'inline-flex', alignItems: 'center', gap: 5, height: 24, padding: '2px 8px',
              font: 'inherit', fontSize: 12, whiteSpace: 'nowrap', cursor: 'pointer', borderRadius: 6,
              border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent',
              color: 'var(--dsw-alias-label-secondary)',
            },
          },
          h(SchopfloorIcon, { size: 14 }),
          h('span', null, t.title),
          active ? h('span', {
            'aria-hidden': 'true', title,
            style: {
              width: 6, height: 6, borderRadius: '50%', display: 'inline-block',
              background: 'var(--dsw-alias-state-business-primary)',
            },
          }) : null)
        }
        ctx.inject(['sidebarRightTabs'], (inj) => {
          const tabs = inj.get ? inj.get('sidebarRightTabs') : ctx.sidebarRightTabs
          return tabs.register({
            id: TAB_ID, kind: 'schopfloor', priority: 'extension',
            title: () => dict(locale).title,
            guide: [{ id: 'schopfloor', order: 100, title: () => dict(locale).title, description: () => dict(locale).desc, icon: SchopfloorIcon }],
          })
        })
        const SchopfloorTitle = () => h('span', {
          style: { display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 },
        },
        h(SchopfloorIcon, { size: 16 }),
        h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, dict(locale).title))
        ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
          { name: 'sidebar.right.pane.tab', key: TAB_ID },
          (p) => h(Panel, {
            locale, session: p && p.sessionId, onStart: startSkill,
            onInit: initManifest, onAddRequirement: addRequirement, onDone: confirmDone,
            onBlind: runBlindAcceptance, onStopBlind: stopBlindAcceptance, onCancel: cancelRequirement,
          })))
        ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
          { name: 'sidebar.right.pane.tab.title', key: TAB_ID },
          SchopfloorTitle))
        ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register(
          { name: 'conversation.session.header.actions', id: 'schopfloor-quick-open' },
          SchopfloorHeaderAction))
      },
    }
  },
})
