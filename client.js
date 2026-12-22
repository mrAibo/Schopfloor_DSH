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
        progress: (n, m) => `${n}/${m}`, percent: (n) => `${n}%`,
        compact: 'Compact', detailed: 'Detailed', view: 'View',
        reqs: 'Requirements', tasks: 'Tasks', active: 'Active tasks', none: 'No tasks yet',
        acceptance: 'Blind acceptance', noAcceptance: 'Not reviewed yet',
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
        cancelledCount: (n) => `${n} cancelled`,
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
      },
      zh: {
        title: 'Schopfloor', desc: '需求、任务与验收进度',
        quickOpen: '打开 Schopfloor', working: 'Schopfloor 正在运行',
        progress: (n, m) => `${n}/${m}`, percent: (n) => `${n}%`,
        compact: '紧凑', detailed: '详细', view: '视图',
        reqs: '需求', tasks: '任务', active: '进行中的任务', none: '暂无任务',
        acceptance: '盲验收', noAcceptance: '尚未验收',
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
        cancelledCount: (n) => `已取消 ${n} 项`,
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
      },
      ru: {
        title: 'Schopfloor', desc: 'Требования, задачи и ход приёмки',
        quickOpen: 'Открыть Schopfloor', working: 'Schopfloor работает',
        progress: (n, m) => `${n}/${m}`, percent: (n) => `${n}%`,
        compact: 'Компактно', detailed: 'Подробно', view: 'Вид',
        reqs: 'Требования', tasks: 'Задачи', active: 'Активные задачи', none: 'Задач пока нет',
        acceptance: 'Слепая приёмка', noAcceptance: 'Приёмки ещё не было',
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
        cancelledCount: (n) => `снято: ${n}`,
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
      },
    }

    const STATUS_COLOR = {
      open: 'var(--dsw-alias-label-tertiary)',
      'in-progress': 'var(--dsw-alias-state-business-primary)',
      done: 'var(--dsw-alias-state-success-primary)',
      cancelled: 'var(--dsw-alias-state-idle-primary)',
      running: 'var(--dsw-alias-state-business-primary)',
      failed: 'var(--dsw-alias-label-error)',
      attention: 'var(--dsw-alias-label-error)',
      interrupted: 'var(--dsw-alias-state-idle-primary)',
    }

    const STATUS_ICON = {
      open: '○',
      'in-progress': '◐',
      done: '✓',
      cancelled: '–',
      running: '◐',
      failed: '!',
      attention: '!',
      interrupted: '‖',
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
      const box = { padding: 12, fontSize: 13, color: 'var(--dsw-alias-label-primary)', overflow: 'auto', height: '100%', boxSizing: 'border-box', lineHeight: 1.4 }
      const muted = { color: 'var(--dsw-alias-label-secondary)' }
      const errStyle = { color: 'var(--dsw-alias-label-error)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }
      const buttonStyle = {
        font: 'inherit', fontSize: 12, padding: '3px 8px', borderRadius: 6, cursor: 'pointer',
        border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'var(--dsw-alias-label-secondary)',
      }
      // Always the full `border`: React resets the colour when `borderColor` disappears next to the shorthand.
      const activeButtonStyle = { ...buttonStyle, color: 'var(--dsw-alias-label-primary)', border: '1px solid var(--dsw-alias-label-tertiary)' }
      const primaryButtonStyle = {
        ...buttonStyle, color: 'var(--dsw-alias-state-business-primary)',
        border: '1px solid var(--dsw-alias-state-business-primary)', fontWeight: 600,
      }
      const plainButtonStyle = {
        font: 'inherit', color: 'inherit', textAlign: 'left', background: 'transparent', border: 'none',
        padding: 0, margin: 0, width: '100%', cursor: 'pointer', display: 'flex', gap: 6, alignItems: 'flex-start',
      }
      const sectionStyle = { marginTop: 14, marginBottom: 4, fontWeight: 600 }
      const cardStyle = { border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 8, padding: 8, marginTop: 8 }
      const captionStyle = { ...muted, fontSize: 11, marginBottom: 3 }
      const inputStyle = {
        font: 'inherit', fontSize: 12, width: '100%', boxSizing: 'border-box', minHeight: 54, padding: '6px 8px',
        borderRadius: 6, border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent',
        color: 'var(--dsw-alias-label-primary)', resize: 'vertical',
      }
      const rowStyle = { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 6 }
      const itemStyle = { padding: '6px 0', borderTop: '1px solid var(--dsw-alias-border-l2)' }
      const detailStyle = { paddingLeft: 22, marginTop: 4 }

      const button = (key, label, onClick, options = {}) => h('button', {
        key, type: 'button', disabled: Boolean(options.disabled), title: options.title, onClick,
        'aria-expanded': options.expanded, 'aria-pressed': options.pressed,
        style: options.disabled ? { ...(options.style || buttonStyle), opacity: 0.6, cursor: 'default' } : (options.style || buttonStyle),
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

      const errorNote = actionError ? h('div', { role: 'alert', style: { ...errStyle, fontSize: 12, marginTop: 6 } }, actionError) : null
      const connectionNote = snap.error
        ? h('div', { role: 'status', style: { marginBottom: 10 } },
          h('div', { style: { ...errStyle, fontWeight: 600 } }, snap.problem ? t.broken : t.error),
          snap.problem ? h('div', { style: { ...muted, marginTop: 4 } }, t.brokenHint) : null,
          snap.problem ? h('div', { style: { ...errStyle, fontFamily: MONO, fontSize: 11, marginTop: 6 } }, snap.problem) : null)
        : null

      if (!st) {
        // Never offer an empty form while the saved requirements merely cannot be read.
        if (snap.error || !snap.loaded) return h('div', { style: box }, connectionNote || h('div', { style: muted }, t.connecting))
        return h('div', { style: box },
          h('div', { style: { fontWeight: 600, fontSize: 14, marginBottom: 6 } }, t.emptyTitle),
          h('div', { style: muted }, t.empty),
          onInit
            ? h('div', { style: { marginTop: 10 } },
              h('textarea', {
                value: initText, placeholder: t.pastePlaceholder, 'aria-label': t.reqs,
                onChange: (event) => setInitText(event.target.value), style: { ...inputStyle, minHeight: 96 },
              }),
              h('div', { style: rowStyle },
                button('parse', busy.init ? t.parsing : t.parse, parseRequirements, { disabled: busy.init || !initText.trim(), style: primaryButtonStyle }),
                onStart ? button('start', busy.start ? t.starting : t.start, startSkill, { disabled: busy.start, title: t.startHint }) : null))
            : null,
          errorNote,
          h('ol', { style: { ...muted, marginTop: 12, paddingLeft: 18 } },
            t.emptySteps.map((step, index) => h('li', { key: index, style: { marginBottom: 3 } }, step))))
      }

      const reqs = st.requirements || []
      const tasks = st.tasks || []
      const done = reqs.filter((r) => r.status === 'done').length
      const cancelled = reqs.filter((r) => r.status === 'cancelled').length
      const total = reqs.length - cancelled
      const pct = total ? Math.round((done / total) * 100) : 0
      const allDone = total > 0 && done === total
      const reviewing = Boolean(busy.blind || snap.acceptanceRunning)
      const isOpen = (id) => (id in expanded ? expanded[id] : mode === 'detailed')
      const toggle = (id) => setExpanded((previous) => ({ ...previous, [id]: !isOpen(id) }))
      const icon = (status) => h('span', {
        'aria-hidden': 'true', style: { flex: 'none', width: 16, color: STATUS_COLOR[status], fontWeight: 700 },
      }, STATUS_ICON[status] || '•')
      const itemHead = (id, status, open, title, meta) => h('button', {
        type: 'button', 'aria-expanded': open, onClick: () => toggle(id), style: plainButtonStyle,
      },
      icon(status),
      h('span', { style: { flex: 'none', ...muted, fontVariantNumeric: 'tabular-nums' } }, id),
      h('span', { style: { flex: 1, minWidth: 0 } },
        h('span', {
          style: open
            ? { display: 'block', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }
            : { display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
        }, title),
        h('span', { style: { display: 'block', fontSize: 11, color: STATUS_COLOR[status] } }, meta)),
      h('span', { 'aria-hidden': 'true', style: { flex: 'none', ...muted } }, open ? '▾' : '▸'))

      // Continue while work remains; once every requirement is done the review is the next step.
      const startButton = onStart
        ? button('start', busy.start ? t.starting : t.resume, startSkill, {
          disabled: busy.start, title: t.startHint, style: allDone ? buttonStyle : primaryButtonStyle,
        })
        : null
      const blindButton = !onBlind ? null
        : reviewing && onStopBlind
          ? button('blind', t.stopBlind, () => act('stop', () => onStopBlind(session), t.blindError), { disabled: busy.stop })
          : button('blind', t.blind, () => act('blind', () => onBlind(session), t.blindError), {
            disabled: reviewing, title: t.blindHint, style: allDone ? primaryButtonStyle : buttonStyle,
          })
      const header = h('div', null,
        h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 8 } },
          h('span', { style: { fontWeight: 600, fontSize: 18, fontVariantNumeric: 'tabular-nums' } }, t.progress(done, total)),
          h('span', { style: { ...muted, fontSize: 11, flex: 1, whiteSpace: 'nowrap' } }, t.percent(pct) + (cancelled ? ' · ' + t.cancelledCount(cancelled) : '')),
          h('div', { style: { display: 'flex', gap: 4 }, role: 'group', 'aria-label': t.view },
            ['compact', 'detailed'].map((key) => button(key, t[key], () => { setMode(key); setExpanded({}) }, {
              pressed: mode === key, style: mode === key ? activeButtonStyle : buttonStyle,
            })))),
        h('div', {
          role: 'progressbar', 'aria-label': t.reqs, 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100,
          style: { height: 6, borderRadius: 3, background: 'var(--dsw-alias-border-l2)', margin: '6px 0 8px' },
        }, h('div', { style: { width: pct + '%', height: '100%', borderRadius: 3, background: 'var(--dsw-alias-state-success-primary)' } })),
        h('div', { style: rowStyle },
          allDone ? [blindButton, startButton] : [startButton, blindButton],
          onAddRequirement
            ? button('add', t.addRequirement, () => setAddingOpen((open) => !open), { expanded: addingOpen, style: addingOpen ? activeButtonStyle : buttonStyle })
            : null),
        reviewing ? h('div', { role: 'status', style: { ...muted, fontSize: 12, marginTop: 6 } }, t.blinding) : null,
        errorNote)
      const addForm = addingOpen && onAddRequirement
        ? h('div', { style: cardStyle },
          h('textarea', {
            value: addText, placeholder: t.addPlaceholder, 'aria-label': t.addRequirement,
            onChange: (event) => setAddText(event.target.value), style: inputStyle,
          }),
          h('div', { style: rowStyle },
            button('save', busy.add ? t.adding : t.add, addRequirement, { disabled: busy.add || !addText.trim(), style: primaryButtonStyle }),
            button('close', t.close, () => { setAddingOpen(false); setAddText('') })))
        : null

      const elapsedOf = (task) => {
        const started = startedAt(task)
        return task.status === 'running' && started !== undefined ? formatDuration(now - started) : ''
      }
      const activeSection = anyRunning
        ? h('div', { style: cardStyle },
          h('div', { style: captionStyle }, t.active),
          tasks.filter((x) => x.status === 'running').map((x) => h('div', { key: x.id, style: { display: 'flex', gap: 6, padding: '2px 0' } },
            icon(x.status),
            h('span', { style: { flex: 1, minWidth: 0, overflowWrap: 'anywhere' } }, x.title,
              h('span', { style: { ...muted, fontSize: 11, marginLeft: 6 } }, x.requirementIds.join(', '))),
            h('span', { style: { flex: 'none', fontSize: 11, ...muted, fontVariantNumeric: 'tabular-nums' } }, elapsedOf(x)))))
        : null

      const requirementRows = reqs.map((r) => {
        const open = isOpen(r.id)
        const stuck = stuckTask(r, tasks)
        const status = stuck ? 'attention' : r.status
        const meta = stuck ? `${t.attention}: ${stuck.id} ${t[stuck.status]}` : t[r.status] || r.status
        const editable = r.status !== 'done' && r.status !== 'cancelled'
        const question = asking && asking.id === r.id ? asking.action : undefined
        const actions = !open || !editable ? null
          : question
            ? h('div', { style: rowStyle },
              h('span', { style: { fontSize: 12 } }, question === 'done' ? t.confirmDoneQuestion : t.cancelQuestion),
              button('yes', question === 'done' ? t.confirm : t.confirmCancel, () => decide(r.id, question), { disabled: busy.decide, style: activeButtonStyle }),
              button('no', question === 'done' ? t.notYet : t.keep, () => setAsking(null)))
            : h('div', { style: rowStyle },
              onDone ? button('done', t.confirmDone, () => setAsking({ id: r.id, action: 'done' })) : null,
              onCancel ? button('cancel', t.cancelRequirement, () => setAsking({ id: r.id, action: 'cancel' })) : null)
        return h('div', { key: r.id, style: itemStyle },
          itemHead(r.id, status, open, r.text, meta),
          open && (r.note || actions)
            ? h('div', { style: detailStyle },
              r.note ? h('div', { style: { ...muted, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, r.note) : null,
              actions)
            : null)
      })

      const taskRows = tasks.map((x) => {
        const open = isOpen(x.id)
        const meta = [t[x.status] || x.status, elapsedOf(x), x.requirementIds.join(', ')].filter(Boolean).join(' · ')
        const long = { ...muted, marginTop: 4, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }
        return h('div', { key: x.id, style: itemStyle },
          itemHead(x.id, x.status, open, x.title, meta),
          x.error || open
            ? h('div', { style: detailStyle },
              x.error
                ? h('div', { style: open ? errStyle : { ...errStyle, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, x.error)
                : null,
              open ? h('div', { style: long }, x.description) : null,
              open && x.summary ? h('div', { style: long }, x.summary) : null,
              open && x.attempts && x.attempts.length ? h('div', { style: { ...captionStyle, marginTop: 4 } }, t.attempts(x.attempts.length)) : null)
            : null)
      })

      const good = 'var(--dsw-alias-state-success-primary)'
      const bad = 'var(--dsw-alias-label-error)'
      const report = st.acceptance
      const verdict = report ? verdictOf(report) : undefined
      const verdictLine = (label, color) => h('div', { style: { fontWeight: 600, color, marginBottom: 4 } }, label)
      const acceptance = report
        ? h('div', { style: cardStyle },
          h('div', { style: captionStyle }, formatTime(report.at)),
          verdictLine(
            verdict === 'pass' ? t.verdictPass : verdict === 'fail' ? t.verdictFail : t.verdictNone,
            verdict === 'pass' ? good : verdict === 'fail' ? bad : 'var(--dsw-alias-label-secondary)'),
          verdict === 'pass' ? null
            : h('div', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12 } }, report.report),
          report.evidence
            ? h('div', { style: { marginTop: 8 } },
              h('div', { style: captionStyle }, t.evidence),
              // The failures themselves are already part of the report text above.
              verdictLine(report.evidence.ok ? t.evidencePass : t.evidenceFail, report.evidence.ok ? good : bad))
            : null)
        : h('div', { style: muted }, t.noAcceptance)

      return h('div', { style: box },
        connectionNote,
        header,
        addForm,
        activeSection,
        h('div', { style: sectionStyle }, t.reqs),
        requirementRows,
        h('div', { style: sectionStyle }, t.tasks),
        taskRows.length ? taskRows : h('div', { style: muted }, t.none),
        h('div', { style: sectionStyle }, t.acceptance),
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
