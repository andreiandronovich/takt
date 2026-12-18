import type { HistoryEntry } from './types'

/** Локальная полночь для отметки времени. */
export function startOfLocalDay(timestamp: number): number {
  const date = new Date(timestamp)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

/** Сдвиг на календарные сутки через локальный конструктор — корректно переживает переход на летнее время. */
export function shiftLocalDays(timestamp: number, days: number): number {
  const date = new Date(timestamp)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime()
}

export interface PeriodStats {
  minutes: number
  sessions: number
}

export interface TodayStats extends PeriodStats {
  dayStart: number
  dayEnd: number
}

export interface WeekDayStats extends PeriodStats {
  dayStart: number
  dayEnd: number
  isToday: boolean
}

function focusBetween(history: readonly HistoryEntry[], start: number, end: number): PeriodStats {
  let minutes = 0
  let sessions = 0
  for (const entry of history) {
    if (entry.phase !== 'focus') continue
    if (entry.completedAt >= start && entry.completedAt < end) {
      minutes += entry.durationMinutes
      sessions += 1
    }
  }
  return { minutes, sessions }
}

export function getTodayStats(history: readonly HistoryEntry[], now: number): TodayStats {
  const dayStart = startOfLocalDay(now)
  const dayEnd = shiftLocalDays(dayStart, 1)
  return { ...focusBetween(history, dayStart, dayEnd), dayStart, dayEnd }
}

/** Семь календарных дней по местному времени: от шести дней назад до сегодня включительно. */
export function getWeekStats(history: readonly HistoryEntry[], now: number): WeekDayStats[] {
  const todayStart = startOfLocalDay(now)
  const days: WeekDayStats[] = []
  for (let offset = -6; offset <= 0; offset += 1) {
    const dayStart = shiftLocalDays(todayStart, offset)
    const dayEnd = shiftLocalDays(dayStart, 1)
    days.push({
      ...focusBetween(history, dayStart, dayEnd),
      dayStart,
      dayEnd,
      isToday: offset === 0,
    })
  }
  return days
}

export function sortHistoryNewestFirst(history: readonly HistoryEntry[]): HistoryEntry[] {
  return [...history].sort((a, b) => b.completedAt - a.completedAt)
}
