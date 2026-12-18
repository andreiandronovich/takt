/** Часики таймера: округление вверх, чтобы на старте было ровно 25:00, а ноль — только в конце. */
export function formatClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export function pluralRu(n: number, one: string, few: string, many: string): string {
  const abs = Math.abs(n)
  const mod100 = abs % 100
  const mod10 = abs % 10
  if (mod100 >= 11 && mod100 <= 14) return many
  if (mod10 === 1) return one
  if (mod10 >= 2 && mod10 <= 4) return few
  return many
}

export function focusCountLabel(count: number): string {
  return `${count} ${pluralRu(count, 'фокус', 'фокуса', 'фокусов')}`
}

export function durationText(minutes: number): string {
  return `${minutes} ${pluralRu(minutes, 'мин', 'мин', 'мин')}`
}

export function formatDurationPhrase(minutes: number): string {
  return `${minutes} ${pluralRu(minutes, 'минута', 'минуты', 'минут')}`
}

const WEEKDAYS_SHORT = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']

export function weekdayShort(timestamp: number): string {
  return WEEKDAYS_SHORT[new Date(timestamp).getDay()]
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** Дата для компактной истории: «18 дек» без точки. */
export function historyDate(timestamp: number): string {
  const months = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек']
  const d = new Date(timestamp)
  return `${d.getDate()} ${months[d.getMonth()]}`
}

export function historyTime(timestamp: number): string {
  const d = new Date(timestamp)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function localDateStamp(timestamp: number): string {
  const d = new Date(timestamp)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function formatMinutesLabel(minutes: number): string {
  return `${minutes} ${pluralRu(minutes, 'минута', 'минуты', 'минут')}`
}

export function sessionsLabel(count: number): string {
  return `${count} ${pluralRu(count, 'сессия', 'сессии', 'сессий')}`
}
