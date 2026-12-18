import { makeId } from './ids'
import { clampInteger, durationMsFor, minutesFor } from './settings'
import type { Phase, Settings, Task, TaskRef, TimerState } from './types'

export type IdFactory = () => string

function defaultSessionId(): string {
  return makeId('session')
}

/**
 * Готовит фазу к старту: полная длительность из актуальных настроек,
 * таймер остановлен и не привязан к задаче.
 */
export function preparePhase(phase: Phase, settings: Settings, cycleDone: number): TimerState {
  let done = clampInteger(cycleDone, 0, settings.cycleSize, 0)
  // Если круг уменьшили меньше уже пройденного, следующий фокус начинает новый круг.
  if (phase === 'focus' && done >= settings.cycleSize) done = 0
  const duration = durationMsFor(phase, settings)
  return {
    phase,
    status: 'idle',
    durationMs: duration,
    remainingMs: duration,
    endsAt: null,
    cycleDone: done,
    sessionTask: null,
    startedAt: null,
    sessionId: null,
  }
}

export function createInitialTimer(settings: Settings): TimerState {
  return preparePhase('focus', settings, 0)
}

export function getRemainingMs(timer: TimerState, now: number): number {
  if (timer.status === 'running' && timer.endsAt !== null) {
    return Math.max(0, timer.endsAt - now)
  }
  return Math.max(0, timer.remainingMs)
}

export function getProgress(timer: TimerState, now: number): number {
  if (timer.durationMs <= 0) return 0
  const elapsed = timer.durationMs - getRemainingMs(timer, now)
  return Math.min(1, Math.max(0, elapsed / timer.durationMs))
}

export function findActiveTask(
  tasks: readonly Task[],
  activeTaskId: string | null,
): Task | null {
  if (!activeTaskId) return null
  return tasks.find((task) => task.id === activeTaskId && !task.done) ?? null
}

/**
 * Запускает подготовленную фазу или продолжает паузу.
 * При старте фокуса привязка к задаче фиксируется и больше не меняется до конца сессии.
 */
export function startTimer(
  timer: TimerState,
  tasks: readonly Task[],
  activeTaskId: string | null,
  settings: Settings,
  now: number,
  makeSessionId: IdFactory = defaultSessionId,
): TimerState {
  if (timer.status === 'running') return timer

  if (timer.status === 'paused') {
    const remaining = Math.max(0, Math.min(timer.durationMs, timer.remainingMs))
    return {
      ...timer,
      status: 'running',
      remainingMs: remaining,
      endsAt: now + remaining,
      sessionId: timer.sessionId ?? makeSessionId(),
    }
  }

  const duration = durationMsFor(timer.phase, settings)
  let sessionTask: TaskRef | null = null
  if (timer.phase === 'focus') {
    const task = findActiveTask(tasks, activeTaskId)
    if (task) sessionTask = { id: task.id, title: task.title }
  }
  return {
    phase: timer.phase,
    status: 'running',
    durationMs: duration,
    remainingMs: duration,
    endsAt: now + duration,
    cycleDone: timer.cycleDone,
    sessionTask,
    startedAt: now,
    sessionId: makeSessionId(),
  }
}

/** Пауза сохраняет остаток; если время уже вышло, состояние не меняется — им займётся reconcile. */
export function pauseTimer(timer: TimerState, now: number): TimerState {
  if (timer.status !== 'running' || timer.endsAt === null) return timer
  if (now >= timer.endsAt) return timer
  return {
    ...timer,
    status: 'paused',
    remainingMs: Math.max(0, timer.endsAt - now),
    endsAt: null,
  }
}

export function toggleTimer(
  timer: TimerState,
  tasks: readonly Task[],
  activeTaskId: string | null,
  settings: Settings,
  now: number,
  makeSessionId: IdFactory = defaultSessionId,
): TimerState {
  if (timer.status === 'running') return pauseTimer(timer, now)
  return startTimer(timer, tasks, activeTaskId, settings, now, makeSessionId)
}

/**
 * Возвращает текущую фазу к полной длительности по актуальным настройкам.
 * Прогресс круга и история не меняются; привязка к задаче снимается.
 */
export function resetTimer(timer: TimerState, settings: Settings): TimerState {
  return preparePhase(timer.phase, settings, timer.cycleDone)
}

/** Ручной выбор фазы готовит её к старту. Активная фаза при этом не засчитывается. */
export function selectPhase(timer: TimerState, phase: Phase, settings: Settings): TimerState {
  if (phase === timer.phase) return timer
  let done = timer.cycleDone
  if (timer.phase === 'long') done = 0
  return preparePhase(phase, settings, done)
}

/**
 * Пропуск переводит к следующей фазе без записи в историю и без засчитывания фокуса.
 * Следующая фаза всегда ждёт ручного старта.
 */
export function skipPhase(timer: TimerState, settings: Settings): TimerState {
  let done = timer.cycleDone
  let next: Phase
  switch (timer.phase) {
    case 'focus':
      // Пропущенный фокус не приближает длинный отдых.
      next = 'short'
      break
    case 'short':
      next = 'focus'
      break
    case 'long':
      next = 'focus'
      done = 0
      break
  }
  return preparePhase(next, settings, done)
}

export function currentFocusOrdinal(timer: TimerState, settings: Settings): number {
  const done = Math.min(timer.cycleDone, settings.cycleSize)
  if (timer.phase === 'focus') return Math.min(done + 1, settings.cycleSize)
  return done
}

/** Человеческое описание позиции в круге для строки прогресса под таймером. */
export function cycleCaption(timer: TimerState, settings: Settings): string {
  const size = settings.cycleSize
  if (timer.phase === 'focus') {
    return `Фокус ${Math.min(timer.cycleDone + 1, size)} из ${size}`
  }
  if (timer.phase === 'long') {
    return timer.cycleDone >= size
      ? `Круг завершён · ${size} из ${size}`
      : `Пройдено ${Math.min(timer.cycleDone, size)} из ${size}`
  }
  return `Пройдено ${Math.min(timer.cycleDone, size)} из ${size}`
}

export { minutesFor }
