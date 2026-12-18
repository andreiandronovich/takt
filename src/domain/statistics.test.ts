import { describe, expect, it } from 'vitest'
import { getTodayStats, getWeekStats, shiftLocalDays, sortHistoryNewestFirst, startOfLocalDay } from './statistics'
import type { HistoryEntry } from './types'

let sequence = 0

function entry(completedAt: number, durationMinutes: number, taskTitle: string | null = 'Задача'): HistoryEntry {
  sequence += 1
  return {
    id: `history-${sequence}`,
    startedAt: completedAt - durationMinutes * 60_000,
    completedAt,
    phase: 'focus',
    taskId: taskTitle ? `task-${sequence}` : null,
    taskTitle,
    durationMinutes,
  }
}

describe('статистика по локальным дням', () => {
  it('без истории все показатели нулевые, демоданных нет', () => {
    const now = new Date(2026, 11, 18, 15, 30).getTime()
    expect(getTodayStats([], now)).toMatchObject({ minutes: 0, sessions: 0 })
    const week = getWeekStats([], now)
    expect(week).toHaveLength(7)
    expect(week.every((day) => day.minutes === 0 && day.sessions === 0)).toBe(true)
    expect(week.filter((day) => day.isToday)).toHaveLength(1)
    expect(week[6].isToday).toBe(true)
  })

  it('сегодня учитываются только сессии в границах текущих местных суток', () => {
    const now = new Date(2026, 11, 18, 15, 30).getTime()
    const dayStart = new Date(2026, 11, 18, 0, 0, 0, 0).getTime()
    const dayEnd = new Date(2026, 11, 19, 0, 0, 0, 0).getTime()
    const history = [
      entry(dayStart - 1, 25, 'Вчера'),
      entry(dayStart, 25, 'Ровно полночь'),
      entry(dayStart + 10 * 3_600_000, 15, 'Утро'),
      entry(dayEnd - 1, 50, null),
      entry(dayEnd, 90, 'Завтра'),
      entry(dayEnd + 3_600_000, 120, 'Завтра днём'),
    ]
    const today = getTodayStats(history, now)
    expect(today).toMatchObject({ minutes: 90, sessions: 3, dayStart, dayEnd })
  })

  it('в итог попадают минуты именно завершённой сессии, а не её порядковый номер', () => {
    const now = new Date(2026, 11, 18, 20, 0).getTime()
    const history = [
      entry(now - 5 * 3_600_000, 1, 'Минутка'),
      entry(now - 3 * 3_600_000, 50, 'Глубокая работа'),
      entry(now - 3_600_000, 25, null),
    ]
    const today = getTodayStats(history, now)
    expect(today.minutes).toBe(76)
    expect(today.sessions).toBe(3)
  })

  it('график за последние 7 дней включает шесть прошлых дней и сегодня, без восьмого дня', () => {
    const now = new Date(2026, 11, 18, 15, 30).getTime()
    const todayStart = startOfLocalDay(now)
    const history = [
      entry(shiftLocalDays(todayStart, -7) + 12 * 3_600_000, 99, 'Слишком давно'),
      entry(shiftLocalDays(todayStart, -6) + 9 * 3_600_000, 25, 'Позавчера-6'),
      entry(shiftLocalDays(todayStart, -5) + 12 * 3_600_000, 50, 'День -5'),
      entry(shiftLocalDays(todayStart, -5) + 15 * 3_600_000, 15, 'День -5 второй'),
      entry(shiftLocalDays(todayStart, -2) + 12 * 3_600_000, 25, 'День -2'),
      entry(shiftLocalDays(todayStart, 0) + 11 * 3_600_000, 25, 'Сегодня'),
      entry(todayStart + 24 * 3_600_000 + 3_600_000, 80, 'Завтра'),
    ]
    const week = getWeekStats(history, now)
    expect(week.map((day) => day.minutes)).toEqual([25, 65, 0, 0, 25, 0, 25])
    expect(week.map((day) => day.sessions)).toEqual([1, 2, 0, 0, 1, 0, 1])
    expect(week.map((day) => day.isToday)).toEqual([false, false, false, false, false, false, true])
    expect(week[6].dayStart).toBe(todayStart)
    expect(week[6].dayEnd).toBe(shiftLocalDays(todayStart, 1))
    // Соседние дни стыкуются без зазоров и перекрытий.
    for (let index = 1; index < week.length; index += 1) {
      expect(week[index].dayStart).toBe(week[index - 1].dayEnd)
    }
  })

  it('неделя строится по календарю и зимой, и летом, и в момент смены суток', () => {
    for (const now of [
      new Date(2026, 0, 1, 0, 0, 1).getTime(),
      new Date(2026, 6, 15, 23, 59, 59).getTime(),
      new Date(2026, 2, 29, 12, 0).getTime(),
      new Date(2026, 9, 25, 12, 0).getTime(),
    ]) {
      const week = getWeekStats([], now)
      expect(week).toHaveLength(7)
      expect(week[6].dayStart).toBe(startOfLocalDay(now))
      expect(week.every((day) => day.dayEnd > day.dayStart)).toBe(true)
      expect(new Date(week[0].dayStart).getHours()).toBe(0)
      expect(new Date(week[6].dayStart).getHours()).toBe(0)
      expect(week[0].dayStart).toBeLessThan(week[6].dayStart)
    }
  })

  it('не фокус-записи, если они случайно оказались в массиве, не попадают в статистику', () => {
    const now = new Date(2026, 11, 18, 15, 30).getTime()
    const forged = { ...entry(now - 3_600_000, 45), phase: 'short' } as unknown as HistoryEntry
    expect(getTodayStats([forged], now)).toMatchObject({ minutes: 0, sessions: 0 })
    expect(getWeekStats([forged], now)[6]).toMatchObject({ minutes: 0, sessions: 0 })
  })

  it('история для показа сортируется от новых к старым, не меняя исходный массив', () => {
    const older = entry(1000, 25, 'Старая')
    const newer = entry(3000, 50, 'Новая')
    const middle = entry(2000, 15, 'Средняя')
    const history = [older, newer, middle]
    expect(sortHistoryNewestFirst(history).map((item) => item.taskTitle)).toEqual([
      'Новая',
      'Средняя',
      'Старая',
    ])
    expect(history.map((item) => item.taskTitle)).toEqual(['Старая', 'Новая', 'Средняя'])
  })
})
