import { describe, expect, it } from 'vitest'
import {
  durationText,
  focusCountLabel,
  formatClock,
  formatDurationPhrase,
  historyDate,
  historyTime,
  localDateStamp,
  pluralRu,
  sessionsLabel,
  weekdayShort,
} from './format'

describe('форматирование', () => {
  it('таймер показывает MM:SS и округляет остаток вверх до последней секунды', () => {
    expect(formatClock(25 * 60_000)).toBe('25:00')
    expect(formatClock(120 * 60_000)).toBe('120:00')
    expect(formatClock(60_000)).toBe('01:00')
    expect(formatClock(59_001)).toBe('01:00')
    expect(formatClock(59_000)).toBe('00:59')
    expect(formatClock(1)).toBe('00:01')
    expect(formatClock(0)).toBe('00:00')
    expect(formatClock(-500)).toBe('00:00')
    // Все значения — две цифры секунд и минимум две цифры минут.
    for (const ms of [0, 500, 999, 1000, 61_000, 599_000, 3_599_000]) {
      expect(formatClock(ms)).toMatch(/^\d{2,}:\d{2}$/)
    }
  })

  it('русские формы числительных', () => {
    expect(pluralRu(1, 'фокус', 'фокуса', 'фокусов')).toBe('фокус')
    expect(pluralRu(2, 'фокус', 'фокуса', 'фокусов')).toBe('фокуса')
    expect(pluralRu(4, 'фокус', 'фокуса', 'фокусов')).toBe('фокуса')
    expect(pluralRu(5, 'фокус', 'фокуса', 'фокусов')).toBe('фокусов')
    expect(pluralRu(11, 'фокус', 'фокуса', 'фокусов')).toBe('фокусов')
    expect(pluralRu(12, 'фокус', 'фокуса', 'фокусов')).toBe('фокусов')
    expect(pluralRu(21, 'фокус', 'фокуса', 'фокусов')).toBe('фокус')
    expect(pluralRu(22, 'фокус', 'фокуса', 'фокусов')).toBe('фокуса')
    expect(focusCountLabel(0)).toBe('0 фокусов')
    expect(focusCountLabel(1)).toBe('1 фокус')
    expect(focusCountLabel(3)).toBe('3 фокуса')
    expect(focusCountLabel(5)).toBe('5 фокусов')
    expect(sessionsLabel(21)).toBe('21 сессия')
    expect(formatDurationPhrase(1)).toBe('1 минута')
    expect(formatDurationPhrase(2)).toBe('2 минуты')
    expect(formatDurationPhrase(11)).toBe('11 минут')
    expect(durationText(25)).toBe('25 мин')
  })

  it('даты и время истории — локальные и без сюрпризов с ведущими нулями', () => {
    const timestamp = new Date(2026, 11, 18, 9, 5).getTime()
    expect(historyDate(timestamp)).toBe('18 дек')
    expect(historyTime(timestamp)).toBe('09:05')
    expect(localDateStamp(timestamp)).toBe('2026-12-18')
    expect(weekdayShort(timestamp)).toBe('пт')
    expect(localDateStamp(new Date(2026, 0, 2, 23, 59).getTime())).toBe('2026-01-02')
  })
})
