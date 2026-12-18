import type { Phase, Settings, ThemePreference } from './types'

export const PHASES: readonly Phase[] = ['focus', 'short', 'long']

export const PHASE_LABELS: Record<Phase, string> = {
  focus: 'Фокус',
  short: 'Короткий отдых',
  long: 'Длинный отдых',
}

export const LIMITS = {
  minutesMin: 1,
  minutesMax: 120,
  cycleMin: 1,
  cycleMax: 12,
  volumeMin: 0,
  volumeMax: 100,
} as const

export const DEFAULT_SETTINGS: Settings = {
  focusMinutes: 25,
  shortMinutes: 5,
  longMinutes: 15,
  cycleSize: 4,
  autoStartFocus: false,
  autoStartBreak: false,
  soundEnabled: true,
  volume: 45,
  notificationsEnabled: false,
  theme: 'system',
}

export function isPhase(value: unknown): value is Phase {
  return value === 'focus' || value === 'short' || value === 'long'
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function clampInteger(value: unknown, min: number, max: number, fallback: number): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback
  return clampNumber(numeric, min, max)
}

function booleanOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function themeOr(value: unknown, fallback: ThemePreference): ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system' ? value : fallback
}

/** Приводит любые внешние данные к допустимым настройкам. */
export function sanitizeSettings(input: unknown): Settings {
  const raw = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {}
  const d = DEFAULT_SETTINGS
  return {
    focusMinutes: clampInteger(raw.focusMinutes, LIMITS.minutesMin, LIMITS.minutesMax, d.focusMinutes),
    shortMinutes: clampInteger(raw.shortMinutes, LIMITS.minutesMin, LIMITS.minutesMax, d.shortMinutes),
    longMinutes: clampInteger(raw.longMinutes, LIMITS.minutesMin, LIMITS.minutesMax, d.longMinutes),
    cycleSize: clampInteger(raw.cycleSize, LIMITS.cycleMin, LIMITS.cycleMax, d.cycleSize),
    autoStartFocus: booleanOr(raw.autoStartFocus, d.autoStartFocus),
    autoStartBreak: booleanOr(raw.autoStartBreak, d.autoStartBreak),
    soundEnabled: booleanOr(raw.soundEnabled, d.soundEnabled),
    volume: clampInteger(raw.volume, LIMITS.volumeMin, LIMITS.volumeMax, d.volume),
    notificationsEnabled: booleanOr(raw.notificationsEnabled, d.notificationsEnabled),
    theme: themeOr(raw.theme, d.theme),
  }
}

export function minutesFor(phase: Phase, settings: Settings): number {
  switch (phase) {
    case 'focus':
      return settings.focusMinutes
    case 'short':
      return settings.shortMinutes
    case 'long':
      return settings.longMinutes
  }
}

export function durationMsFor(phase: Phase, settings: Settings): number {
  return minutesFor(phase, settings) * 60_000
}
