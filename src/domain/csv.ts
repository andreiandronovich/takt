import type { HistoryEntry } from './types'

export const CSV_HEADER = 'дата,задача,длительность в минутах'

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** Локальные дата и время завершения в машиночитаемом виде: ГГГГ-ММ-ДД ЧЧ:мм. */
export function formatCsvDate(timestamp: number): string {
  const d = new Date(timestamp)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`
  }
  return value
}

/**
 * Полный экспорт завершённых фокус-сессий в хронологическом порядке.
 * Первая строка — требуемые заголовки; перевод строки CRLF удобен для Excel.
 */
export function buildHistoryCsv(history: readonly HistoryEntry[]): string {
  const rows = [...history]
    .filter((entry) => entry.phase === 'focus')
    .sort((a, b) => a.completedAt - b.completedAt)
    .map((entry) =>
      [
        formatCsvDate(entry.completedAt),
        entry.taskTitle ?? 'Без задачи',
        String(entry.durationMinutes),
      ]
        .map(escapeCsvCell)
        .join(','),
    )
  return [CSV_HEADER, ...rows].join('\r\n') + '\r\n'
}
