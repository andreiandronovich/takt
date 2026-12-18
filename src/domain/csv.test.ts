import { describe, expect, it } from 'vitest'
import { CSV_HEADER, buildHistoryCsv, escapeCsvCell, formatCsvDate } from './csv'
import type { HistoryEntry } from './types'

function entry(overrides: Partial<HistoryEntry> = {}): HistoryEntry {
  const completedAt = new Date(2026, 11, 18, 14, 5).getTime()
  return {
    id: 'history-1',
    startedAt: completedAt - 25 * 60_000,
    completedAt,
    phase: 'focus',
    taskId: 'task-1',
    taskTitle: 'Отчёт',
    durationMinutes: 25,
    ...overrides,
  }
}

describe('экспорт истории в CSV', () => {
  it('пустая история даёт только строку заголовков', () => {
    expect(CSV_HEADER).toBe('дата,задача,длительность в минутах')
    expect(buildHistoryCsv([])).toBe('дата,задача,длительность в минутах\r\n')
  })

  it('строка содержит локальные дату и время, название задачи и длительность', () => {
    const completedAt = new Date(2026, 11, 18, 9, 7).getTime()
    const csv = buildHistoryCsv([entry({ completedAt, taskTitle: 'Глубокий фокус', durationMinutes: 50 })])
    expect(formatCsvDate(completedAt)).toBe('2026-12-18 09:07')
    expect(csv).toBe(
      'дата,задача,длительность в минутах\r\n' +
        '2026-12-18 09:07,Глубокий фокус,50\r\n',
    )
  })

  it('сессия без задачи экспортируется с понятной подписью', () => {
    const csv = buildHistoryCsv([entry({ taskId: null, taskTitle: null, durationMinutes: 15 })])
    expect(csv.split('\r\n')[1]).toBe('2026-12-18 14:05,Без задачи,15')
  })

  it('запятые, кавычки и переводы строк в названии экранируются по RFC 4180', () => {
    expect(escapeCsvCell('Простой текст')).toBe('Простой текст')
    expect(escapeCsvCell('Отчёт, часть 2')).toBe('"Отчёт, часть 2"')
    expect(escapeCsvCell('Строка "в кавычках"')).toBe('"Строка ""в кавычках"""')
    expect(escapeCsvCell('Первая\nВторая')).toBe('"Первая\nВторая"')
    const csv = buildHistoryCsv([entry({ taskTitle: 'План, "финал"\nвторая строка' })])
    expect(csv).toBe(
      'дата,задача,длительность в минутах\r\n' +
        '2026-12-18 14:05,"План, ""финал""\nвторая строка",25\r\n',
    )
  })

  it('строки идут в хронологическом порядке, даже если история хранится иначе', () => {
    const later = entry({
      id: 'b',
      completedAt: new Date(2026, 11, 18, 16, 0).getTime(),
      taskTitle: 'Позже',
      durationMinutes: 50,
    })
    const earlier = entry({
      id: 'a',
      completedAt: new Date(2026, 11, 17, 23, 59).getTime(),
      taskTitle: 'Раньше',
      durationMinutes: 25,
    })
    const lines = buildHistoryCsv([later, earlier]).trimEnd().split('\r\n')
    expect(lines).toHaveLength(3)
    expect(lines[0]).toBe(CSV_HEADER)
    expect(lines[1]).toBe('2026-12-17 23:59,Раньше,25')
    expect(lines[2]).toBe('2026-12-18 16:00,Позже,50')
  })

  it('дата с ведущими нулями не теряет разряды', () => {
    expect(formatCsvDate(new Date(2026, 0, 2, 3, 4).getTime())).toBe('2026-01-02 03:04')
  })
})
