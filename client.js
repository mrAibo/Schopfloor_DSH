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
        acceptance: 'Blind acceptance', noAcceptance: 'No acceptance report yet',
        evidence: 'Deterministic evidence', reviewer: 'Reviewer verdict',
        evidencePass: 'Passed', evidenceFail: 'Failed', evidenceMissing: 'No evidence checks yet',
        verdictPass: 'No mismatches', verdictFail: 'Mismatches reported', noReview: 'No verdict',
        attempts: (n) => `${n} attempt(s)`,
        connecting: 'Loading…', emptyTitle: 'No manifest yet',
        empty: 'Paste a numbered list of requirements below, or into the chat and ask the model to call guardian_init.',
        start: 'Start Schopfloor', starting: 'Starting Schopfloor…',
        startHint: 'Sends /schopfloor to this chat.',
        startError: 'Could not start Schopfloor. Open a chat session and try again.',
        pastePlaceholder: 'Paste a numbered list of requirements (1. …, 2. …)…',
        parse: 'Parse requirements', parsing: 'Parsing…',
        parseError: 'Could not parse the requirements.',
        addRequirement: '+ Add requirement',
        addPlaceholder: 'New requirement(s), e.g. 14. Export the report to Markdown.',
        add: 'Add', adding: 'Adding…',
        addError: 'Could not add the requirement.',
        confirmDone: 'Confirm done',
        confirmDoneQuestion: 'Mark this requirement as done?',
        confirm: 'Confirm', cancel: 'Cancel',
        doneError: 'Could not mark the requirement as done.',
        blind: 'Blind acceptance', blinding: 'Blind acceptance…',
        blindError: 'Could not run blind acceptance.',
        cancelRequirement: 'Cancel', cancelQuestion: 'Cancel this requirement?',
        confirmCancel: 'Confirm cancel', cancelError: 'Could not cancel the requirement.',
        emptySteps: [
          'Write requirements as a numbered list (1. …, 2. …).',
          'The agent creates the manifest and starts independent tasks.',
          'Track progress here; you can ask the agent for the next step.',
        ],
        error: 'Cannot load state, retrying…',
        open: 'open', 'in-progress': 'in progress', done: 'done', cancelled: 'cancelled',
        running: 'running', failed: 'failed', interrupted: 'interrupted',
        showDetails: 'Details', hideDetails: 'Hide',
      },
      zh: {
        title: 'Schopfloor', desc: '需求、任务与验收进度',
        quickOpen: '打开 Schopfloor', working: 'Schopfloor 正在运行',
        progress: (n, m) => `${n}/${m}`, percent: (n) => `${n}%`,
        compact: '紧凑', detailed: '详细', view: '视图',
        reqs: '需求', tasks: '任务', active: '进行中的任务', none: '暂无任务',
        acceptance: '盲验收', noAcceptance: '尚未生成验收报告',
        evidence: '确定性证据', reviewer: '审查结论',
        evidencePass: '通过', evidenceFail: '失败', evidenceMissing: '尚未执行证据检查',
        verdictPass: '未发现差异', verdictFail: '发现差异', noReview: '暂无结论',
        attempts: (n) => `${n} 次尝试`,
        connecting: '加载中…', emptyTitle: '尚无需求清单',
        empty: '在下方或对话中粘贴编号需求列表，并让模型调用 guardian_init。',
        start: '启动 Schopfloor', starting: '正在启动 Schopfloor…',
        startHint: '在当前对话发送 /schopfloor。',
        startError: '无法启动 Schopfloor，请打开对话后重试。',
        pastePlaceholder: '粘贴编号需求列表（1. …，2. …）…',
        parse: '解析需求', parsing: '解析中…',
        parseError: '无法解析需求。',
        addRequirement: '+ 添加需求',
        addPlaceholder: '新需求，例如：14. 将报告导出为 Markdown。',
        add: '添加', adding: '添加中…',
        addError: '无法添加需求。',
        confirmDone: '确认完成',
        confirmDoneQuestion: '将此需求标记为已完成？',
        confirm: '确认', cancel: '取消',
        doneError: '无法将需求标记为已完成。',
        blind: '盲验收', blinding: '盲验收中…',
        blindError: '无法运行盲验收。',
        cancelRequirement: '取消', cancelQuestion: '取消此需求？',
        confirmCancel: '确认取消', cancelError: '无法取消该需求。',
        emptySteps: [
          '用编号列表写需求（1. …，2. …）。',
          '代理会创建清单并启动独立任务。',
          '在此查看进度，也可以让代理继续下一步。',
        ],
        error: '无法加载状态，正在重试…',
        open: '待办', 'in-progress': '进行中', done: '已完成', cancelled: '已取消',
        running: '运行中', failed: '失败', interrupted: '已中断',
        showDetails: '详情', hideDetails: '收起',
      },
      ru: {
        title: 'Schopfloor', desc: 'Требования, задачи и ход приёмки',
        quickOpen: 'Открыть Schopfloor', working: 'Schopfloor работает',
        progress: (n, m) => `${n}/${m}`, percent: (n) => `${n}%`,
        compact: 'Компактно', detailed: 'Подробно', view: 'Вид',
        reqs: 'Требования', tasks: 'Задачи', active: 'Активные задачи', none: 'Задач пока нет',
        acceptance: 'Слепая приёмка', noAcceptance: 'Отчёт о приёмке ещё не готов',
        evidence: 'Детерминированная проверка', reviewer: 'Вердикт ревьюера',
        evidencePass: 'Пройдена', evidenceFail: 'Провалена', evidenceMissing: 'Проверок ещё не было',
        verdictPass: 'No mismatches', verdictFail: 'Есть расхождения', noReview: 'Нет вердикта',
        attempts: (n) => `попыток: ${n}`,
        connecting: 'Загрузка…', emptyTitle: 'Манифеста пока нет',
        empty: 'Вставьте нумерованный список требований ниже или в чат и попросите модель вызвать guardian_init.',
        start: 'Запустить Schopfloor', starting: 'Запуск Schopfloor…',
        startHint: 'Отправляет /schopfloor в этот чат.',
        startError: 'Не удалось запустить Schopfloor. Откройте чат и попробуйте снова.',
        pastePlaceholder: 'Вставьте нумерованный список требований (1. …, 2. …)…',
        parse: 'Разобрать требования', parsing: 'Разбор…',
        parseError: 'Не удалось разобрать требования.',
        addRequirement: '+ Добавить требование',
        addPlaceholder: 'Новое требование, например: 14. Добавить экспорт отчёта в Markdown.',
        add: 'Добавить', adding: 'Добавление…',
        addError: 'Не удалось добавить требование.',
        confirmDone: 'Подтвердить готово',
        confirmDoneQuestion: 'Отметить требование как выполненное?',
        confirm: 'Подтвердить', cancel: 'Отмена',
        doneError: 'Не удалось отметить требование как выполненное.',
        blind: 'Слепая приёмка', blinding: 'Слепая приёмка…',
        blindError: 'Не удалось запустить слепую приёмку.',
        cancelRequirement: 'Отменить', cancelQuestion: 'Отменить это требование?',
        confirmCancel: 'Подтвердить отмену', cancelError: 'Не удалось отменить требование.',
        emptySteps: [
          'Напишите требования нумерованным списком (1. …, 2. …).',
          'Агент создаст манифест и запустит независимые задачи.',
          'Следите за прогрессом здесь; следующий шаг можно попросить у агента.',
        ],
        error: 'Не удалось загрузить состояние, повтор…',
        open: 'открыто', 'in-progress': 'в работе', done: 'готово', cancelled: 'отменено',
        running: 'выполняется', failed: 'ошибка', interrupted: 'прервано',
        showDetails: 'Подробнее', hideDetails: 'Свернуть',
      },
    }

    const STATUS_COLOR = {
      open: 'var(--dsw-alias-label-tertiary)',
      'in-progress': 'var(--dsw-alias-state-business-primary)',
      done: 'var(--dsw-alias-state-success-primary)',
      cancelled: 'var(--dsw-alias-state-idle-primary)',
      running: 'var(--dsw-alias-state-business-primary)',
      failed: 'var(--dsw-alias-label-error)',
      interrupted: 'var(--dsw-alias-state-idle-primary)',
    }

    const STATUS_ICON = {
      open: '○',
      'in-progress': '◐',
      done: '✓',
      cancelled: '–',
      running: '◐',
      failed: '!',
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

    function verdictOf(report) {
      const text = String(report || '').trim()
      return /^No mismatches[.!]?$/i.test(text) ? 'pass' : 'fail'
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
      const fail = () => {
        if (!channel.stopped && !channel.snap.error) emitChannel(channel, { ...channel.snap, error: true, loaded: true })
      }
      const receive = (text) => {
        if (channel.stopped) return
        let body
        try { body = JSON.parse(text) } catch { fail(); return }
        if (!body || body.ok !== true) { fail(); return }
        const value = body.value || {}
        emitChannel(channel, { root: value.root == null ? null : value.root, state: value.state || undefined, error: false, loaded: true })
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
      const { locale, session, onStart, onInit, onAddRequirement, onDone, onBlind, onCancel } = props
      const [snap, setSnap] = React.useState({ root: null, state: undefined, error: false, loaded: false })
      const [mode, setMode] = React.useState('compact')
      const [expanded, setExpanded] = React.useState({})
      const [now, setNow] = React.useState(Date.now())
      const [starting, setStarting] = React.useState(false)
      const [startError, setStartError] = React.useState(false)
      const [initText, setInitText] = React.useState('')
      const [initBusy, setInitBusy] = React.useState(false)
      const [addingOpen, setAddingOpen] = React.useState(false)
      const [addText, setAddText] = React.useState('')
      const [addBusy, setAddBusy] = React.useState(false)
      const [confirming, setConfirming] = React.useState(null)
      const [doneBusy, setDoneBusy] = React.useState(null)
      const [blindBusy, setBlindBusy] = React.useState(false)
      const [cancelling, setCancelling] = React.useState(null)
      const [cancelBusy, setCancelBusy] = React.useState(null)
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
      const errStyle = { ...muted, color: 'var(--dsw-alias-label-error)', marginBottom: 8 }
      const buttonStyle = {
        font: 'inherit', fontSize: 11, padding: '2px 8px', borderRadius: 6, cursor: 'pointer',
        border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'var(--dsw-alias-label-secondary)',
      }
      const activeButtonStyle = { ...buttonStyle, color: 'var(--dsw-alias-label-primary)' }
      const primaryButtonStyle = {
        ...buttonStyle, color: 'var(--dsw-alias-state-business-primary)',
        borderColor: 'var(--dsw-alias-state-business-primary)', fontSize: 12, padding: '5px 10px', fontWeight: 600,
      }
      const sectionStyle = { marginTop: 14, marginBottom: 4, fontWeight: 600 }
      const cardStyle = { border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 8, padding: 8, marginTop: 8 }
      const inputStyle = {
        font: 'inherit', fontSize: 12, width: '100%', boxSizing: 'border-box', minHeight: 54, padding: '6px 8px',
        borderRadius: 6, border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent',
        color: 'var(--dsw-alias-label-primary)', resize: 'vertical',
      }
      const rowStyle = { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 6 }
      const err = snap.error ? h('div', { style: errStyle }, t.error) : null
      const messageOf = (error, fallback) => {
        const text = error && error.message ? String(error.message) : ''
        return text || fallback
      }
      const actionErrorNote = actionError
        ? h('div', { role: 'alert', style: { ...errStyle, marginBottom: 0, fontSize: 11, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, actionError)
        : null

      const parseRequirements = async () => {
        if (!onInit || initBusy || !initText.trim()) return
        setInitBusy(true)
        setActionError('')
        try {
          await onInit(session, initText)
          setInitText('')
        } catch (error) {
          setActionError(messageOf(error, t.parseError))
        } finally {
          setInitBusy(false)
        }
      }
      const addRequirement = async () => {
        if (!onAddRequirement || addBusy || !addText.trim()) return
        setAddBusy(true)
        setActionError('')
        try {
          await onAddRequirement(session, addText)
          setAddText('')
          setAddingOpen(false)
        } catch (error) {
          setActionError(messageOf(error, t.addError))
        } finally {
          setAddBusy(false)
        }
      }
      const confirmDone = async (id) => {
        if (!onDone || doneBusy) return
        setDoneBusy(id)
        setActionError('')
        try {
          await onDone(session, id)
          setConfirming(null)
        } catch (error) {
          setActionError(messageOf(error, t.doneError))
        } finally {
          setDoneBusy(null)
        }
      }
      const runBlind = async () => {
        if (!onBlind || blindBusy) return
        setBlindBusy(true)
        setActionError('')
        try {
          await onBlind(session)
        } catch (error) {
          setActionError(messageOf(error, t.blindError))
        } finally {
          setBlindBusy(false)
        }
      }
      const confirmCancel = async (id) => {
        if (!onCancel || cancelBusy) return
        setCancelBusy(id)
        setActionError('')
        try {
          await onCancel(session, id)
          setCancelling(null)
        } catch (error) {
          setActionError(messageOf(error, t.cancelError))
        } finally {
          setCancelBusy(null)
        }
      }

      const startSkill = async () => {
        if (!onStart || starting) return
        setStarting(true)
        setStartError(false)
        try {
          await onStart(session)
        } catch {
          setStartError(true)
        } finally {
          setStarting(false)
        }
      }
      const startButton = onStart
        ? h('button', {
          type: 'button', disabled: starting, onClick: startSkill, title: t.startHint,
          style: starting ? { ...primaryButtonStyle, opacity: 0.6, cursor: 'default' } : primaryButtonStyle,
        }, starting ? t.starting : t.start)
        : null
      const startErrorNote = startError
        ? h('div', { role: 'alert', style: { ...errStyle, marginBottom: 0, fontSize: 11 } }, t.startError)
        : null
      const blindButton = onBlind
        ? h('button', {
          type: 'button', disabled: blindBusy, title: t.blind, onClick: runBlind,
          style: blindBusy ? { ...buttonStyle, opacity: 0.6, cursor: 'default' } : buttonStyle,
        }, blindBusy ? t.blinding : t.blind)
        : null
      const initForm = onInit && snap.loaded
        ? h('div', { style: { marginTop: 10 } },
          h('textarea', {
            value: initText, placeholder: t.pastePlaceholder, 'aria-label': t.parse,
            onChange: (event) => setInitText(event.target.value), style: inputStyle,
          }),
          h('div', { style: rowStyle },
            h('button', {
              type: 'button', disabled: initBusy || !initText.trim(), onClick: parseRequirements,
              style: initBusy || !initText.trim() ? { ...primaryButtonStyle, opacity: 0.6, cursor: 'default' } : primaryButtonStyle,
            }, initBusy ? t.parsing : t.parse),
            actionErrorNote))
        : null

      if (!st) {
        return h('div', { style: box }, err,
          h('div', { style: { fontWeight: 600, fontSize: 14, marginBottom: 6 } }, t.emptyTitle),
          h('div', { style: muted }, snap.loaded ? t.empty : t.connecting),
          snap.loaded && startButton
            ? h('div', { style: { marginTop: 10 } },
              startButton,
              h('div', { style: { ...muted, fontSize: 11, marginTop: 4 } }, t.startHint),
              startErrorNote ? h('div', { style: { marginTop: 4 } }, startErrorNote) : null)
            : null,
          initForm,
          snap.loaded
            ? h('ol', { style: { ...muted, marginTop: 8, paddingLeft: 18 } },
              t.emptySteps.map((step, index) => h('li', { key: index, style: { marginBottom: 3 } }, step)))
            : null)
      }

      const reqs = st.requirements || []
      const tasks = st.tasks || []
      const done = reqs.filter((r) => r.status === 'done').length
      const pct = reqs.length ? Math.round((done / reqs.length) * 100) : 0
      const colorOf = (status) => STATUS_COLOR[status] || 'var(--dsw-alias-label-tertiary)'
      const iconOf = (status) => STATUS_ICON[status] || '•'
      const running = tasks.filter((x) => x.status === 'running')
      const toggle = (id) => setExpanded((previous) => ({ ...previous, [id]: !previous[id] }))

      const header = h('div', { style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8, marginBottom: 10 } },
        h('span', { style: { fontWeight: 600, fontSize: 14 } }, t.title),
        h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, minWidth: 0 } },
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center', justifyContent: 'flex-end' } },
            onAddRequirement
              ? h('button', {
                type: 'button', 'aria-expanded': addingOpen, title: t.addRequirement,
                onClick: () => setAddingOpen((open) => !open),
                style: addingOpen ? activeButtonStyle : buttonStyle,
              }, t.addRequirement)
              : null,
            startButton,
            blindButton,
            h('div', { style: { display: 'flex', gap: 4 }, role: 'group', 'aria-label': t.view },
              ['compact', 'detailed'].map((key) => h('button', {
                key, type: 'button', title: t[key], 'aria-pressed': mode === key,
                onClick: () => setMode(key), style: mode === key ? activeButtonStyle : buttonStyle,
              }, t[key])))),
          startErrorNote))
      const addForm = addingOpen && onAddRequirement
        ? h('div', { style: { ...cardStyle, marginTop: 0, marginBottom: 8 } },
          h('textarea', {
            value: addText, placeholder: t.addPlaceholder, 'aria-label': t.addRequirement,
            onChange: (event) => setAddText(event.target.value), style: inputStyle,
          }),
          h('div', { style: rowStyle },
            h('button', {
              type: 'button', disabled: addBusy || !addText.trim(), onClick: addRequirement,
              style: addBusy || !addText.trim() ? { ...primaryButtonStyle, opacity: 0.6, cursor: 'default' } : primaryButtonStyle,
            }, addBusy ? t.adding : t.add),
            h('button', {
              type: 'button', onClick: () => { setAddingOpen(false); setAddText('') }, style: buttonStyle,
            }, t.cancel)))
        : null

      const activeSection = running.length
        ? h('div', { style: cardStyle },
          h('div', { style: { fontSize: 11, ...muted, marginBottom: 4, textTransform: 'uppercase', letterSpacing: 0.4 } }, t.active),
          running.map((x) => {
            const started = startedAt(x)
            const elapsed = started === undefined ? '' : formatDuration(now - started)
            return h('div', { key: x.id, style: { display: 'flex', gap: 6, alignItems: 'flex-start', padding: '3px 0' } },
              h('span', { title: t[x.status] || x.status, 'aria-hidden': 'true', style: { flex: 'none', width: 16, color: colorOf(x.status), fontWeight: 700 } }, iconOf(x.status)),
              h('span', { style: { flex: 'none', ...muted } }, x.id),
              h('div', { style: { minWidth: 0, flex: 1 } },
                h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '2px 6px', alignItems: 'baseline' } },
                  h('span', { style: { fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' } }, x.title),
                  h('span', { style: { fontSize: 11, ...muted, fontVariantNumeric: 'tabular-nums' } }, elapsed),
                  h('span', { style: { fontSize: 11, ...muted } }, x.requirementIds.join(', ')))))
          }))
        : null

      const requirementRows = reqs.map((r) => {
        const open = Boolean(expanded[r.id])
        const long = String(r.text || '').length > 90 || Boolean(r.note)
        const editable = r.status !== 'done' && r.status !== 'cancelled'
        const rowActions = []
        if (editable && onDone) {
          if (confirming === r.id) {
            rowActions.push(
              h('span', { key: 'done-q', style: { fontSize: 11, ...muted } }, t.confirmDoneQuestion),
              h('button', {
                key: 'done-confirm', type: 'button', disabled: doneBusy === r.id, onClick: () => confirmDone(r.id),
                style: doneBusy === r.id ? { ...activeButtonStyle, opacity: 0.6, cursor: 'default' } : activeButtonStyle,
              }, t.confirm),
              h('button', { key: 'done-dismiss', type: 'button', onClick: () => setConfirming(null), style: buttonStyle }, t.cancel))
          } else {
            rowActions.push(h('button', {
              key: 'done', type: 'button', title: t.confirmDone, onClick: () => setConfirming(r.id), style: buttonStyle,
            }, t.confirmDone))
          }
        }
        if (editable && onCancel) {
          if (cancelling === r.id) {
            rowActions.push(
              h('span', { key: 'cancel-q', style: { fontSize: 11, ...muted } }, t.cancelQuestion),
              h('button', {
                key: 'cancel-confirm', type: 'button', disabled: cancelBusy === r.id, onClick: () => confirmCancel(r.id),
                style: cancelBusy === r.id ? { ...activeButtonStyle, opacity: 0.6, cursor: 'default' } : activeButtonStyle,
              }, t.confirmCancel),
              h('button', { key: 'cancel-dismiss', type: 'button', onClick: () => setCancelling(null), style: buttonStyle }, t.cancel))
          } else {
            rowActions.push(h('button', {
              key: 'cancel', type: 'button', title: t.cancelRequirement, onClick: () => setCancelling(r.id), style: buttonStyle,
            }, t.cancelRequirement))
          }
        }
        return h('div', { key: r.id, style: { display: 'flex', gap: 6, alignItems: 'flex-start', padding: '5px 0', borderTop: '1px solid var(--dsw-alias-border-l2)' } },
          h('span', { title: t[r.status] || r.status, 'aria-hidden': 'true', style: { flex: 'none', width: 16, color: colorOf(r.status), fontWeight: 700, marginTop: 1 } }, iconOf(r.status)),
          h('span', { style: { flex: 'none', ...muted, fontVariantNumeric: 'tabular-nums' } }, r.id),
          h('div', { style: { minWidth: 0, flex: 1 } },
            h('div', { style: { whiteSpace: (mode === 'detailed' || open) ? 'pre-wrap' : 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', overflowWrap: 'anywhere' } }, r.text),
            h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '2px 8px', alignItems: 'center', marginTop: 2 } },
              h('span', { style: { fontSize: 11, color: colorOf(r.status) } }, t[r.status] || r.status),
              long
                ? h('button', {
                  type: 'button', 'aria-expanded': open, title: open ? t.hideDetails : t.showDetails,
                  onClick: () => toggle(r.id),
                  style: { ...buttonStyle, border: 'none', padding: '0 2px' },
                }, (open ? '▾ ' : '▸ ') + (open ? t.hideDetails : t.showDetails))
                : null),
            open
              ? h('blockquote', { style: { margin: '6px 0 0', padding: '6px 8px', borderLeft: '2px solid var(--dsw-alias-border-l2)', fontFamily: MONO, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12 } }, r.text)
              : null,
            (r.note && (mode === 'detailed' || open))
              ? h('div', { style: { ...muted, marginTop: 4, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, r.note)
              : null,
            rowActions.length ? h('div', { style: { ...rowStyle, marginTop: 4 } }, rowActions) : null))
      })

      const taskRows = tasks.length
        ? tasks.map((x) => {
          const open = Boolean(expanded[x.id])
          const started = startedAt(x)
          const elapsed = x.status === 'running' && started !== undefined ? formatDuration(now - started) : ''
          return h('div', { key: x.id, style: { display: 'flex', gap: 6, alignItems: 'flex-start', padding: '5px 0', borderTop: '1px solid var(--dsw-alias-border-l2)' } },
            h('span', { title: t[x.status] || x.status, 'aria-hidden': 'true', style: { flex: 'none', width: 16, color: colorOf(x.status), fontWeight: 700, marginTop: 1 } }, iconOf(x.status)),
            h('span', { style: { flex: 'none', ...muted, fontVariantNumeric: 'tabular-nums' } }, x.id),
            h('div', { style: { minWidth: 0, flex: 1 } },
              h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '2px 6px', alignItems: 'baseline' } },
                h('span', { style: { fontWeight: 500 } }, x.title),
                h('span', { style: { fontSize: 11, color: colorOf(x.status) } }, t[x.status] || x.status),
                elapsed ? h('span', { style: { fontSize: 11, ...muted, fontVariantNumeric: 'tabular-nums' } }, elapsed) : null,
                h('span', { style: { fontSize: 11, ...muted } }, x.requirementIds.join(', ')),
                String(x.description || '').length > 80
                  ? h('button', {
                    type: 'button', 'aria-expanded': open, title: open ? t.hideDetails : t.showDetails,
                    onClick: () => toggle(x.id),
                    style: { ...buttonStyle, border: 'none', padding: '0 2px' },
                  }, (open ? '▾ ' : '▸ ') + (open ? t.hideDetails : t.showDetails))
                  : null),
              (mode === 'detailed' || open)
                ? h('div', { style: { ...muted, marginTop: 4, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, x.description)
                : null,
              (x.attempts && x.attempts.length)
                ? h('div', { style: { ...muted, fontSize: 11, marginTop: 2 } }, t.attempts(x.attempts.length))
                : null,
              x.error ? h('div', { style: { ...errStyle, marginBottom: 0, marginTop: 4, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, x.error) : null,
              (!x.error && x.summary) ? h('div', { style: { ...muted, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', marginTop: 2 } }, x.summary) : null))
        })
        : [h('div', { key: 'none', style: muted }, t.none)]

      const acceptance = st.acceptance
        ? h('div', { style: { ...cardStyle } },
          h('div', { style: { ...muted, fontSize: 11, marginBottom: 6 } }, formatTime(st.acceptance.at)),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
            h('div', { style: { flex: '1 1 150px', minWidth: 0 } },
              h('div', { style: { fontSize: 11, ...muted, marginBottom: 3, textTransform: 'uppercase', letterSpacing: 0.4 } }, t.evidence),
              st.acceptance.evidence
                ? h('div', {
                  style: {
                    fontSize: 12, fontWeight: 600, marginBottom: 4,
                    color: st.acceptance.evidence.ok ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-label-error)',
                  },
                }, st.acceptance.evidence.ok ? t.evidencePass : t.evidenceFail)
                : h('div', { style: { ...muted, fontSize: 12 } }, t.evidenceMissing),
              st.acceptance.evidence && !st.acceptance.evidence.ok
                ? (st.acceptance.evidence.failures || []).map((item, index) => h('div', {
                  key: index, style: { ...errStyle, marginBottom: 2, fontSize: 11, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
                }, `${item.taskId}${item.artifact ? ' · ' + item.artifact : ''}: ${item.code} — ${item.message}`))
                : null),
            h('div', { style: { flex: '1 1 150px', minWidth: 0 } },
              h('div', { style: { fontSize: 11, ...muted, marginBottom: 3, textTransform: 'uppercase', letterSpacing: 0.4 } }, t.reviewer),
              h('div', {
                style: {
                  fontSize: 12, fontWeight: 600, marginBottom: 4,
                  color: verdictOf(st.acceptance.report) === 'pass' ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-label-error)',
                },
              }, verdictOf(st.acceptance.report) === 'pass' ? t.verdictPass : t.verdictFail),
              h('div', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontFamily: MONO, fontSize: 12 } }, st.acceptance.report))))
        : h('div', { style: muted }, t.noAcceptance)

      return h('div', { style: box },
        err,
        header,
        actionError ? h('div', { style: { marginBottom: 8 } }, actionErrorNote) : null,
        addForm,
        h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 4 } },
          h('span', { style: { fontWeight: 600, fontSize: 18, fontVariantNumeric: 'tabular-nums' } }, t.progress(done, reqs.length)),
          h('span', { style: { ...muted, fontSize: 11 } }, t.percent(pct))),
        h('div', { style: { height: 6, borderRadius: 3, background: 'var(--dsw-alias-border-l2)', marginBottom: 10 } },
          h('div', { style: { width: pct + '%', height: '100%', borderRadius: 3, background: 'var(--dsw-alias-state-success-primary)' } })),
        activeSection,
        h('div', { style: sectionStyle }, t.reqs),
        requirementRows.length ? requirementRows : h('div', { style: muted }, t.none),
        h('div', { style: sectionStyle }, t.tasks),
        taskRows,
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
            throw new Error(error && error.message ? String(error.message) : 'Request failed')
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
          React.useEffect(() => { if (sessionId) autoOpen(sessionId) }, [sessionId])
          React.useEffect(() => {
            try { return locale && typeof locale.subscribe === 'function' ? locale.subscribe(bump) : undefined } catch { return undefined }
          }, [locale])
          const t = dict(locale)
          const st = snap.state
          const active = Boolean(st && (
            (st.tasks || []).some((x) => x.status === 'running')
            || (st.requirements || []).some((x) => x.status === 'in-progress')))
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
            onBlind: runBlindAcceptance, onCancel: cancelRequirement,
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
