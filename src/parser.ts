const MARKER = /^(\s*)(?:#{1,6}\s+)?(?:\d+[.)]|[-*•])\s+(.*)$/
const HEADING = /^\s*#{1,6}\s/
const CHECKBOX = /^\[[ xX]\]\s+/
const indentOf = (space: string): number => space.replace(/\t/g, '    ').length
const ABBREVIATIONS = new Set([
  'dr', 'mr', 'mrs', 'ms', 'prof', 'e.g', 'i.e', 'fig', 'no', 'vs', 'etc',
  'др', 'т.е', 'т.д', 'т.п', 'см', 'рис', 'стр', 'им', 'ул', 'г', 'гг', 'проф', 'акад', 'тыс', 'руб', 'млн', 'млрд',
])

const hasMarker = (text: string): boolean => text.split(/\r?\n/).some((line) => MARKER.test(line))

/** Removes a wrapping quote pair or Markdown code fence when it encloses a list. */
function unwrapDelimiters(text: string): string {
  const trimmed = text.trim()
  if (!trimmed.includes('\n')) return text
  if (trimmed.startsWith('```')) {
    const inner = trimmed.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '')
    if (inner !== trimmed && hasMarker(inner)) return inner
  }
  for (const quote of ['"', "'", '`']) {
    if (trimmed.length > 2 && trimmed.startsWith(quote) && trimmed.endsWith(quote)) {
      const inner = trimmed.slice(1, -1)
      if (hasMarker(inner)) return inner
    }
  }
  return text
}

/** Splits free text into sentences without cutting abbreviations or decimal numbers. */
function splitSentences(line: string): string[] {
  const out: string[] = []
  let start = 0
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch !== '.' && ch !== '!' && ch !== '?') continue
    let end = i + 1
    while (end < line.length && (line[end] === '.' || line[end] === '!' || line[end] === '?')) end++
    if (end >= line.length || !/\s/.test(line[end]!)) {
      i = end - 1
      continue
    }
    let next = end
    while (next < line.length && /\s/.test(line[next]!)) next++
    if (next >= line.length) break
    let boundary = true
    if (ch === '.') {
      const before = line.slice(start, i)
      const token = /([A-Za-zА-Яа-яЁё]+)$/.exec(before)?.[1] ?? ''
      const nextChar = line[next]!
      if (token.length === 1 || ABBREVIATIONS.has(token.toLowerCase())) boundary = false
      if (!/[A-Za-zА-Яа-яЁё]/.test(nextChar)) boundary = false
      if (/^[a-zа-яё]/.test(nextChar)) boundary = false
    }
    if (boundary) {
      const sentence = line.slice(start, end).trim()
      if (sentence) out.push(sentence)
      start = next
      i = next - 1
    }
  }
  const tail = line.slice(start).trim()
  if (tail) out.push(tail)
  return out
}

/**
 * Разбор текста требований на пункты (дословно, trim, без маркеров).
 * Есть маркеры списка → пункт на маркер, строки без маркера дописываются к предыдущему пункту,
 * вложенные подпункты (отступ от 2 пробелов) остаются внутри родителя отдельными строками.
 * Заголовки разделов и вводная фраза с двоеточием пунктами не становятся (они есть в `sourceText`);
 * прочий текст до первого маркера сохраняется первым пунктом, чтобы не потерять требование. Внешние кавычки/код-фенс вокруг списка
 * снимаются. Нет маркеров → пункт на предложение/строку (сокращения и десятичные не режутся).
 */
export function parseRequirements(text: string): string[] {
  const lines = unwrapDelimiters(text).split(/\r?\n/)
  if (lines.some((l) => MARKER.test(l))) {
    const items: string[] = []
    const preamble: string[] = []
    let topIndent = 0
    for (const line of lines) {
      const m = MARKER.exec(line)
      if (m) {
        const indent = indentOf(m[1] ?? '')
        if (items.length && indent >= topIndent + 2) {
          items[items.length - 1] += '\n' + line.trim()
        } else {
          topIndent = indent
          items.push((m[2] ?? '').trim().replace(CHECKBOX, ''))
        }
      } else if (line.trim() && !HEADING.test(line)) {
        if (items.length) items[items.length - 1] += ' ' + line.trim()
        else preamble.push(line.trim())
      }
    }
    const intro = preamble.join(' ')
    if (intro && !/[:：]$/.test(intro)) items.unshift(intro)
    return items.filter(Boolean)
  }
  return lines.flatMap((line) => (line.trim() ? splitSentences(line.trim()) : []))
}

/** `R01`, `T12`, `R100`. */
export function formatId(prefix: 'R' | 'T', n: number): string {
  return prefix + String(n).padStart(2, '0')
}
