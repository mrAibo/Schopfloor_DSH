// Вкладка «Guardian» в правой панели DSH. Классический скрипт: React берётся у хоста.
window.__ModuleLoader__.load({
  id: 'dsh-requirement-guardian',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const TAB_ID = 'dsh-requirement-guardian:panel'
    const POLL_MS = 2000

    const T = {
      en: {
        title: 'Guardian', desc: 'Requirements, tasks and acceptance progress',
        progress: (n, m) => `${n} of ${m} done`, tasks: 'Active tasks', none: 'No active tasks',
        recent: 'Finished / failed tasks', acceptance: 'Blind acceptance',
        empty: 'No manifest yet. Ask the model to call guardian_init.', error: 'Cannot load state, retrying…',
        open: 'open', 'in-progress': 'in progress', done: 'done', cancelled: 'cancelled',
        running: 'running', failed: 'failed', interrupted: 'interrupted',
      },
      zh: {
        title: 'Guardian', desc: '需求、任务与验收进度',
        progress: (n, m) => `${m} 项中已完成 ${n} 项`, tasks: '进行中的任务', none: '没有进行中的任务',
        recent: '已完成 / 失败任务', acceptance: '盲验收',
        empty: '尚无需求清单。请让模型调用 guardian_init。', error: '无法加载状态，正在重试…',
        open: '待办', 'in-progress': '进行中', done: '已完成', cancelled: '已取消',
        running: '运行中', failed: '失败', interrupted: '已中断',
      },
      ru: {
        title: 'Guardian', desc: 'Требования, задачи и ход приёмки',
        progress: (n, m) => `${n} из ${m} готово`, tasks: 'Активные задачи', none: 'Нет активных задач',
        recent: 'Завершённые и сбойные', acceptance: 'Слепая приёмка',
        empty: 'Манифеста пока нет. Попросите модель вызвать guardian_init.', error: 'Не удалось загрузить состояние, повтор…',
        open: 'открыто', 'in-progress': 'в работе', done: 'готово', cancelled: 'отменено',
        running: 'в работе', failed: 'ошибка', interrupted: 'прервано',
      },
    }
    const COLOR = { open: '#8a8f98', 'in-progress': '#3b82f6', done: '#22c55e', cancelled: '#ef4444', running: '#3b82f6', failed: '#ef4444', interrupted: '#f59e0b' }

    /** Язык DSH (ctx.locale), иначе язык браузера; по умолчанию en. */
    function dict(locale) {
      let id = ''
      try { id = (locale && locale.getSnapshot().active) || '' } catch { /* без сервиса — язык браузера */ }
      id = String(id || navigator.language || 'en').toLowerCase().slice(0, 2)
      return T[id] || T.en
    }

    function Panel(props) {
      const { locale, sessionId } = props
      const [snap, setSnap] = React.useState({ revision: -1, state: undefined, error: false })
      const [, bump] = React.useReducer((n) => n + 1, 0)
      const session = sessionId

      React.useEffect(() => {
        let stop = false
        let timer
        async function tick() {
          try {
            const url = '/guardian/api/state' + (session ? '?session=' + encodeURIComponent(session) : '')
            const res = await fetch(url, { cache: 'no-store' })
            const body = await res.json()
            if (!body.ok) throw new Error('bad response')
            const state = body.value.state || undefined
            const revision = state ? state.revision : 0
            // Перерисовка только при смене revision (или выходе из ошибки).
            if (!stop) setSnap((p) => (p.error || p.revision !== revision ? { revision, state, error: false } : p))
          } catch {
            if (!stop) setSnap((p) => (p.error ? p : { ...p, error: true }))
          }
          if (!stop) timer = setTimeout(tick, POLL_MS)
        }
        tick()
        return () => { stop = true; clearTimeout(timer) }
      }, [session])

      React.useEffect(() => {
        try { return locale && locale.subscribe ? locale.subscribe(bump) : undefined } catch { return undefined }
      }, [locale])

      const t = dict(locale)
      const st = snap.state
      const box = { padding: 12, fontSize: 13, color: 'var(--dsw-alias-text-primary, inherit)', overflow: 'auto', height: '100%', boxSizing: 'border-box' }
      const muted = { color: 'var(--dsw-alias-text-secondary, #8a8f98)' }
      const err = snap.error ? h('div', { style: { ...muted, color: '#ef4444', marginBottom: 8 } }, t.error) : null
      if (!st) return h('div', { style: box }, err, h('div', { style: muted }, t.empty))

      const reqs = st.requirements
      const done = reqs.filter((r) => r.status === 'done').length
      const running = st.tasks.filter((x) => x.status === 'running')
      const others = st.tasks.filter((x) => x.status !== 'running')
      const recent = [...others.filter((x) => x.status !== 'done'), ...others.filter((x) => x.status === 'done').slice(-3)]
      const pct = reqs.length ? Math.round((done / reqs.length) * 100) : 0
      return h('div', { style: box },
        err,
        h('div', { style: { marginBottom: 4, fontWeight: 600 } }, t.progress(done, reqs.length)),
        h('div', { style: { height: 6, borderRadius: 3, background: 'var(--dsw-alias-border-default, rgba(128,128,128,.25))', marginBottom: 12 } },
          h('div', { style: { width: pct + '%', height: '100%', borderRadius: 3, background: COLOR.done } })),
        h('div', null, reqs.map((r) => h('div', { key: r.id, style: { display: 'flex', gap: 8, alignItems: 'baseline', padding: '3px 0' } },
          h('span', { title: t[r.status] || r.status, style: { flex: 'none', width: 8, height: 8, borderRadius: 4, background: COLOR[r.status] || '#8a8f98', transform: 'translateY(-1px)' } }),
          h('span', { style: { flex: 'none', ...muted } }, r.id),
          h('div', { style: { minWidth: 0 } },
            h('span', { style: r.status === 'cancelled' ? { textDecoration: 'line-through', ...muted } : undefined }, r.text),
            h('span', { style: { ...muted, fontSize: 11, marginLeft: 6 } }, `[${t[r.status] || r.status}]`),
            r.note ? h('div', { style: { ...muted, fontSize: 11, marginTop: 2 } }, r.note) : null)))),
        h('div', { style: { marginTop: 14, marginBottom: 4, fontWeight: 600 } }, t.tasks),
        running.length
          ? running.map((x) => h('div', { key: x.id, style: { padding: '3px 0' } }, `${x.id} ${x.title} `, h('span', { style: muted }, '→ ' + x.requirementIds.join(', '))))
          : h('div', { style: muted }, t.none),
        recent.length
          ? h('div', { style: { marginTop: 14 } },
              h('div', { style: { marginBottom: 4, fontWeight: 600 } }, t.recent),
              recent.map((x) => h('div', { key: x.id, style: { padding: '3px 0' } },
                h('span', { style: { color: COLOR[x.status] || muted.color, marginRight: 6 } }, `[${t[x.status] || x.status}]`),
                `${x.id} ${x.title}`,
                x.error ? h('div', { style: { color: '#ef4444', fontSize: 11, marginTop: 1 } }, x.error) : null)))
          : null,
        st.acceptance
          ? h('div', { style: { marginTop: 14 } },
              h('div', { style: { marginBottom: 4, fontWeight: 600 } },
                `${t.acceptance} `,
                h('span', { style: { ...muted, fontWeight: 400, fontSize: 11 } }, String(st.acceptance.at || '').slice(0, 16).replace('T', ' '))),
              h('div', { style: { ...muted, whiteSpace: 'pre-wrap', fontSize: 12 } }, st.acceptance.report))
          : null)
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
          (p) => h(Panel, { locale, sessionId: p && p.sessionId })))
      },
    }
  },
})
