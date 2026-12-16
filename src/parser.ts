const MARKER = /^\s*(?:\d+[.)]|[-*•])\s+(.*)$/

/**
 * Разбор текста требований на пункты (дословно, trim, без маркеров).
 * Есть маркеры списка → пункт на маркер, строки без маркера дописываются к предыдущему пункту
 * (shortcut: текст до первого маркера теряется из пунктов, но остаётся в sourceText).
 * Нет маркеров → пункт на предложение/строку.
 */
export function parseRequirements(text: string): string[] {
  const lines = text.split(/\r?\n/)
  if (lines.some((l) => MARKER.test(l))) {
    const items: string[] = []
    for (const line of lines) {
      const m = MARKER.exec(line)
      if (m) items.push((m[1] ?? '').trim())
      else if (line.trim() && items.length) items[items.length - 1] += ' ' + line.trim()
    }
    return items.filter(Boolean)
  }
  // shortcut: делим по . ! ? и пробелу; сокращения вроде «e.g.» режутся — пользователь правит пункты.
  return lines.flatMap((l) => l.trim().split(/(?<=[.!?])\s+/)).map((s) => s.trim()).filter(Boolean)
}

/** `R01`, `T12`, `R100`. */
export function formatId(prefix: 'R' | 'T', n: number): string {
  return prefix + String(n).padStart(2, '0')
}
