// Вкладка «Guardian» в правой панели DSH. Классический скрипт: React берётся у хоста.
window.__ModuleLoader__.load({
  id: 'dsh-requirement-guardian',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const TAB_ID = 'dsh-requirement-guardian:panel'
    const STREAM_PATH = '/guardian/api/events'

    const T = {
      en: {
        title: 'Guardian', desc: 'Requirements, tasks and acceptance progress', progress: (n, m) => `${n} of ${m} done`,
        tasks: 'Tasks', none: 'No tasks yet', acceptance: 'Blind acceptance', noAcceptance: 'No acceptance report yet',
        connecting: 'Loading…', empty: 'No manifest yet. Ask the model to call guardian_init.', error: 'Cannot load state, retrying…',
        open: 'open', 'in-progress': 'in progress', done: 'done', cancelled: 'cancelled', running: 'running', failed: 'failed', interrupted: 'interrupted',
      },
      zh: {
        title: 'Guardian', desc: '需求、任务与验收进度', progress: (n, m) => `${m} 项中已完成 ${n} 项`,
        tasks: '任务', none: '暂无任务', acceptance: '盲验收', noAcceptance: '尚未生成验收报告',
        connecting: '加载中…', empty: '尚无需求清单。请让模型调用 guardian_init。', error: '无法加载状态，正在重试…',
        open: '待办', 'in-progress': '进行中', done: '已完成', cancelled: '已取消', running: '运行中', failed: '失败', interrupted: '已中断',
      },
      ru: {
        title: 'Guardian', desc: 'Требования, задачи и ход приёмки', progress: (n, m) => `${n} из ${m} готово`,
        tasks: 'Задачи', none: 'Задач пока нет', acceptance: 'Слепая приёмка', noAcceptance: 'Отчёт о приёмке ещё не готов',
        connecting: 'Загрузка…', empty: 'Манифеста пока нет. Попросите модель вызвать guardian_init.', error: 'Не удалось загрузить состояние, повтор…',
        open: 'открыто', 'in-progress': 'в работе', done: 'готово', cancelled: 'отменено', running: 'выполняется', failed: 'ошибка', interrupted: 'прервано',
      },
    }

    const STATUS_COLOR = {
      open: 'var(--dsw-alias-label-tertiary)',
      'in-progress': 'var(--dsw-alias-state-business-primary)',
      done: 'var(--dsw-alias-state-success-primary)',
      cancelled: 'var(--dsw-alias-label-error)',
      running: 'var(--dsw-alias-state-business-primary)',
      failed: 'var(--dsw-alias-label-error)',
      interrupted: 'var(--dsw-alias-state-idle-primary)',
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

    function Panel(props) {
      const { locale, session } = props
      const [snap, setSnap] = React.useState({ root: null, state: undefined, error: false, loaded: false })
      const [, bump] = React.useReducer((n) => n + 1, 0)

      React.useEffect(() => {
        let stopped = false
        let source
        let abort
        let retryTimer
        const url = STREAM_PATH + (session ? '?session=' + encodeURIComponent(session) : '')
        const fail = () => {
          if (!stopped) setSnap((p) => (p.error ? p : { ...p, error: true, loaded: true }))
        }
        const receive = (text) => {
          if (stopped) return
          let body
          try { body = JSON.parse(text) } catch { fail(); return }
          if (!body || body.ok !== true) { fail(); return }
          const value = body.value || {}
          setSnap({ root: value.root == null ? null : value.root, state: value.state || undefined, error: false, loaded: true })
        }
        const transport = typeof globalThis !== 'undefined' && globalThis.__DSH_TRANSPORT__
          && typeof globalThis.__DSH_TRANSPORT__.fetch === 'function' ? globalThis.__DSH_TRANSPORT__.fetch.bind(globalThis.__DSH_TRANSPORT__) : undefined

        if (transport) {
          const connect = async () => {
            while (!stopped) {
              abort = typeof AbortController !== 'undefined' ? new AbortController() : undefined
              try {
                const res = await transport(url, {
                  method: 'GET', cache: 'no-store', headers: { accept: 'text/event-stream' }, signal: abort && abort.signal,
                })
                if (!res || !res.ok || !res.body || !res.body.getReader) throw new Error('stream unavailable')
                const reader = res.body.getReader()
                const decoder = new TextDecoder()
                let buffer = ''
                for (;;) {
                  const chunk = await reader.read()
                  if (stopped) return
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
                if (stopped) return
                fail()
              }
              if (stopped) return
              await new Promise((resolve) => { retryTimer = setTimeout(resolve, 1500) })
            }
          }
          void connect()
        } else if (typeof EventSource !== 'undefined') {
          source = new EventSource(url)
          source.onmessage = (event) => receive(event.data)
          source.onerror = () => fail()
        } else {
          fail()
        }

        return () => {
          stopped = true
          if (abort) abort.abort()
          if (source) source.close()
          if (retryTimer) clearTimeout(retryTimer)
        }
      }, [session])

      React.useEffect(() => {
        try { return locale && locale.subscribe ? locale.subscribe(bump) : undefined } catch { return undefined }
      }, [locale])

      const t = dict(locale)
      const st = snap.state
      const box = { padding: 12, fontSize: 13, color: 'var(--dsw-alias-label-primary)', overflow: 'auto', height: '100%', boxSizing: 'border-box' }
      const muted = { color: 'var(--dsw-alias-label-secondary)' }
      const errStyle = { ...muted, color: 'var(--dsw-alias-label-error)', marginBottom: 8 }
      const err = snap.error ? h('div', { style: errStyle }, t.error) : null
      if (!st) return h('div', { style: box }, err, h('div', { style: muted }, snap.loaded ? t.empty : t.connecting))

      const reqs = st.requirements || []
      const done = reqs.filter((r) => r.status === 'done').length
      const tasks = st.tasks || []
      const pct = reqs.length ? Math.round((done / reqs.length) * 100) : 0
      const colorOf = (status) => STATUS_COLOR[status] || 'var(--dsw-alias-label-tertiary)'

      return h('div', { style: box },
        err,
        h('div', { style: { marginBottom: 4, fontWeight: 600 } }, t.progress(done, reqs.length)),
        h('div', { style: { height: 6, borderRadius: 3, background: 'var(--dsw-alias-border-l2)', marginBottom: 12 } },
          h('div', { style: { width: pct + '%', height: '100%', borderRadius: 3, background: 'var(--dsw-alias-state-success-primary)' } })),
        reqs.map((r) => h('div', { key: r.id, style: { display: 'flex', gap: 8, alignItems: 'flex-start', padding: '4px 0' } },
          h('span', { title: t[r.status], style: { flex: 'none', width: 8, height: 8, borderRadius: 4, marginTop: 5, background: colorOf(r.status) } }),
          h('span', { style: { flex: 'none', ...muted } }, r.id),
          h('div', { style: { minWidth: 0, flex: '1' } },
            h('div', null,
              h('span', { style: r.status === 'cancelled' ? { textDecoration: 'line-through', ...muted } : undefined }, r.text),
              ' ',
              h('span', { style: { fontSize: 11, color: colorOf(r.status), whiteSpace: 'nowrap' } }, t[r.status] || r.status)),
            r.note ? h('div', { style: { ...muted, marginTop: 2, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, r.note) : null))),
        h('div', { style: { marginTop: 14, marginBottom: 4, fontWeight: 600 } }, t.tasks),
        tasks.length
          ? tasks.map((x) => h('div', { key: x.id, style: { padding: '4px 0' } },
            h('div', null,
              `${x.id} ${x.title} `,
              h('span', { style: { ...muted, color: colorOf(x.status) } }, t[x.status] || x.status),
              h('span', { style: muted }, ' · ' + x.requirementIds.join(', '))),
            x.error ? h('div', { style: { ...errStyle, marginBottom: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, x.error) : null,
            (!x.error && x.summary) ? h('div', { style: { ...muted, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, x.summary) : null))
          : h('div', { style: muted }, t.none),
        h('div', { style: { marginTop: 14 } },
          h('div', { style: { marginBottom: 4, fontWeight: 600 } }, t.acceptance),
          st.acceptance
            ? [
              h('div', { key: 'at', style: { ...muted, fontSize: 11, marginBottom: 4 } }, formatTime(st.acceptance.at)),
              h('div', { key: 'report', style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, st.acceptance.report),
            ]
            : h('div', { style: muted }, t.noAcceptance)))
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        let locale
        try { locale = ctx.locale } catch { locale = undefined }
        ctx.inject(['sidebarRightTabs'], (inj) => {
          const tabs = inj.get ? inj.get('sidebarRightTabs') : ctx.sidebarRightTabs
          return tabs.register({
            id: TAB_ID, kind: 'guardian', priority: 'extension',
            title: () => dict(locale).title,
            guide: [{ id: 'guardian', order: 100, title: () => dict(locale).title, description: () => dict(locale).desc }],
          })
        })
        ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
          { name: 'sidebar.right.pane.tab', key: TAB_ID },
          (p) => h(Panel, { locale, session: p && p.sessionId })))
      },
    }
  },
})
