import { isPhase, sanitizeSettings, durationMsFor } from './settings'
import { preparePhase } from './timer'
import type { HistoryEntry, Phase, Settings, TaktData, Task, TaskRef, TimerState } from './types'
import { createInitialData, normalizeTaskTitle } from './store'

export const STORAGE_KEY = 'takt:state:v1'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function sanitizeTasks(input: unknown): Task[] {
  if (!Array.isArray(input)) return []
  const ids = new Set<string>()
  const tasks: Task[] = []
  for (const raw of input) {
    if (!isRecord(raw)) continue
    if (typeof raw.id !== 'string' || raw.id.length === 0 || ids.has(raw.id)) continue
    if (typeof raw.title !== 'string') continue
    const title = normalizeTaskTitle(raw.title)
    if (!title) continue
    ids.add(raw.id)
    tasks.push({
      id: raw.id,
      title,
      done: raw.done === true,
      completedFocuses:
        finiteNumber(raw.completedFocuses) && raw.completedFocuses > 0
          ? Math.min(Math.floor(raw.completedFocuses), 1_000_000)
          : 0,
      createdAt: finiteNumber(raw.createdAt) ? raw.createdAt : 0,
    })
  }
  return tasks
}

function sanitizeHistory(input: unknown): HistoryEntry[] {
  if (!Array.isArray(input)) return []
  const entries: HistoryEntry[] = []
  const ids = new Set<string>()
  input.forEach((raw, index) => {
    if (!isRecord(raw)) return
    if (raw.phase !== undefined && raw.phase !== 'focus') return
    if (!finiteNumber(raw.completedAt) || raw.completedAt <= 0) return
    if (!finiteNumber(raw.durationMinutes) || raw.durationMinutes <= 0) return
    const completedAt = raw.completedAt
    const startedAt =
      finiteNumber(raw.startedAt) && raw.startedAt <= completedAt
        ? raw.startedAt
        : completedAt - raw.durationMinutes * 60_000
    let id =
      typeof raw.id === 'string' && raw.id.length > 0 ? raw.id : `restored-${completedAt}-${index}`
    while (ids.has(id)) id = `${id}-${index}`
    ids.add(id)
    const taskTitle =
      typeof raw.taskTitle === 'string' && raw.taskTitle.trim().length > 0
        ? normalizeTaskTitle(raw.taskTitle)
        : null
    entries.push({
      id,
      startedAt,
      completedAt,
      phase: 'focus',
      taskId: typeof raw.taskId === 'string' && raw.taskId.length > 0 ? raw.taskId : null,
      taskTitle,
      durationMinutes: Math.min(120, Math.max(1, Math.round(raw.durationMinutes))),
    })
  })
  return entries
}

function sanitizeTaskRef(input: unknown): TaskRef | null {
  if (!isRecord(input)) return null
  if (typeof input.id !== 'string' || !input.id || typeof input.title !== 'string') return null
  const title = normalizeTaskTitle(input.title)
  return title ? { id: input.id, title } : null
}

function sanitizeTimer(input: unknown, settings: Settings, now: number): TimerState {
  if (!isRecord(input)) return preparePhase('focus', settings, 0)
  const phase: Phase = isPhase(input.phase) ? input.phase : 'focus'
  const status =
    input.status === 'running' || input.status === 'paused' || input.status === 'idle'
      ? input.status
      : 'idle'
  let cycleDone = finiteNumber(input.cycleDone)
    ? Math.min(settings.cycleSize, Math.max(0, Math.round(input.cycleDone)))
    : 0
  if (phase === 'focus' && cycleDone >= settings.cycleSize) cycleDone = 0

  if (status === 'idle') return preparePhase(phase, settings, cycleDone)

  const minDuration = 60_000
  const maxDuration = 120 * 60_000
  const savedDuration = finiteNumber(input.durationMs)
    ? Math.min(maxDuration, Math.max(minDuration, Math.round(input.durationMs)))
    : durationMsFor(phase, settings)
  const sessionTask = phase === 'focus' ? sanitizeTaskRef(input.sessionTask) : null
  const startedAt = finiteNumber(input.startedAt) ? input.startedAt : null

  if (status === 'running') {
    if (!finiteNumber(input.endsAt)) return preparePhase(phase, settings, cycleDone)
    const endsAt = input.endsAt
    const sessionId =
      typeof input.sessionId === 'string' && input.sessionId.length > 0
        ? input.sessionId
        : `restored-${startedAt ?? endsAt - savedDuration}-${endsAt}`
    return {
      phase,
      status: 'running',
      durationMs: savedDuration,
      remainingMs: savedDuration,
      endsAt,
      cycleDone,
      sessionTask,
      startedAt: startedAt ?? endsAt - savedDuration,
      sessionId,
    }
  }

  const remaining = finiteNumber(input.remainingMs)
    ? Math.min(savedDuration, Math.max(0, Math.round(input.remainingMs)))
    : savedDuration
  const sessionId =
    typeof input.sessionId === 'string' && input.sessionId.length > 0
      ? input.sessionId
      : `restored-${now}-${Math.round(remaining)}`
  return {
    phase,
    status: 'paused',
    durationMs: savedDuration,
    remainingMs: remaining,
    endsAt: null,
    cycleDone,
    sessionTask,
    startedAt: startedAt ?? now - (savedDuration - remaining),
    sessionId,
  }
}

/** Терпимо разбирает сохранённый снимок; при повреждении возвращает чистый старт. */
export function parseStoredData(raw: string | null, now: number): TaktData {
  if (!raw) return createInitialData()
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return createInitialData()
  }
  if (!isRecord(parsed)) return createInitialData()

  const settings = sanitizeSettings(parsed.settings)
  const tasks = sanitizeTasks(parsed.tasks)
  const history = sanitizeHistory(parsed.history)
  const activeCandidate = parsed.activeTaskId
  const activeTaskId =
    typeof activeCandidate === 'string' &&
    tasks.some((task) => task.id === activeCandidate && !task.done)
      ? activeCandidate
      : null
  const timer = sanitizeTimer(parsed.timer, settings, now)
  return { version: 1, settings, tasks, activeTaskId, history, timer }
}

export function loadTaktData(
  storage: Pick<Storage, 'getItem'> | null | undefined = globalThis.localStorage,
  now: number = Date.now(),
): TaktData {
  try {
    return parseStoredData(storage?.getItem(STORAGE_KEY) ?? null, now)
  } catch {
    return createInitialData()
  }
}

export function saveTaktData(
  data: TaktData,
  storage: Pick<Storage, 'setItem'> | null | undefined = globalThis.localStorage,
): boolean {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(data))
    return Boolean(storage)
  } catch {
    return false
  }
}
