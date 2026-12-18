import { makeId } from './ids'
import { DEFAULT_SETTINGS, sanitizeSettings } from './settings'
import { createInitialTimer, preparePhase, startTimer } from './timer'
import type { IdFactory } from './timer'
import type { Completion, Phase, ReconcileResult, TaktData, Task } from './types'

export const TASK_TITLE_MAX = 120

export function createInitialData(settings = DEFAULT_SETTINGS): TaktData {
  return {
    version: 1,
    settings,
    tasks: [],
    activeTaskId: null,
    history: [],
    timer: createInitialTimer(settings),
  }
}

export interface ReconcileOptions {
  /**
   * true — приложение само обнаружило конец фазы во время работы открытой вкладки
   * и может запустить следующую фазу по настройке автозапуска. Новый отсчёт начинается
   * от момента обнаружения, поэтому цепочка сессий не начисляется задним числом.
   * false — данные только что загружены после перезагрузки: следующая фаза всегда ждёт старта.
   */
  allowAutoStart?: boolean
  makeId?: IdFactory
}

/**
 * Единственное место, где фаза превращается в завершённую.
 * Чистая функция: один и тот же вход всегда даёт один результат, а состояние
 * после завершения уже не является running, поэтому повторный вызов ничего не добавит.
 */
export function reconcileExpired(
  data: TaktData,
  now: number,
  options: ReconcileOptions = {},
): ReconcileResult {
  const { timer, settings } = data
  if (timer.status !== 'running' || timer.endsAt === null || now < timer.endsAt) {
    return { data, completion: null }
  }

  const completedAt = timer.endsAt
  const finishedPhase = timer.phase
  const durationMinutes = Math.max(1, Math.round(timer.durationMs / 60_000))
  let cycleDone = timer.cycleDone
  let nextPhase: Phase
  let tasks = data.tasks
  let history = data.history

  if (finishedPhase === 'focus') {
    cycleDone += 1
    nextPhase = cycleDone >= settings.cycleSize ? 'long' : 'short'

    // Дополнительная защита от повторного начисления: id сессии — это id записи истории.
    const entryId = timer.sessionId ?? `session-${timer.startedAt ?? completedAt}-${completedAt}`
    const alreadyRecorded = history.some((entry) => entry.id === entryId)
    const sessionTask = timer.sessionTask
    if (!alreadyRecorded) {
      if (sessionTask) {
        tasks = tasks.map((task) =>
          task.id === sessionTask.id
            ? { ...task, completedFocuses: task.completedFocuses + 1 }
            : task,
        )
      }
      history = [
        ...history,
        {
          id: entryId,
          startedAt: timer.startedAt ?? completedAt - timer.durationMs,
          completedAt,
          phase: 'focus',
          taskId: sessionTask?.id ?? null,
          taskTitle: sessionTask?.title ?? null,
          durationMinutes,
        },
      ]
    }
  } else if (finishedPhase === 'short') {
    nextPhase = 'focus'
  } else {
    nextPhase = 'focus'
    cycleDone = 0
  }

  // Следующая фаза сначала всегда готовится как остановленная.
  let nextTimer = preparePhase(nextPhase, settings, cycleDone)
  const autoStartSetting = nextPhase === 'focus' ? settings.autoStartFocus : settings.autoStartBreak
  if (options.allowAutoStart && autoStartSetting) {
    // Старт от now: даже если вкладка проснулась поздно, пропущенные фазы не догоняются.
    nextTimer = startTimer(nextTimer, tasks, data.activeTaskId, settings, now, options.makeId)
  }

  const completion: Completion = {
    phase: finishedPhase,
    completedAt,
    durationMinutes,
    taskTitle: finishedPhase === 'focus' ? (timer.sessionTask?.title ?? null) : null,
    nextPhase,
    autoStarted: nextTimer.status === 'running',
  }

  return {
    data: { ...data, tasks, history, timer: nextTimer },
    completion,
  }
}

/**
 * Применяет настройки. Активная (идущая или поставленная на паузу) фаза сохраняет
 * свои зафиксированные длительность и остаток; новая длительность начнёт действовать
 * со следующей фазы. У подготовленной фазы длительность обновляется сразу.
 */
export function applySettings(data: TaktData, nextSettings: unknown): TaktData {
  const settings = sanitizeSettings(nextSettings)
  let timer = data.timer

  if (settings.cycleSize !== data.settings.cycleSize) {
    if (timer.phase === 'long') {
      timer = { ...timer, cycleDone: Math.min(timer.cycleDone, settings.cycleSize) }
    } else if (timer.cycleDone >= settings.cycleSize) {
      timer = { ...timer, cycleDone: 0 }
    }
  }

  if (timer.status === 'idle') {
    timer = preparePhase(timer.phase, settings, timer.cycleDone)
  }

  return { ...data, settings, timer }
}

export function normalizeTaskTitle(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, TASK_TITLE_MAX)
}

export function addTask(
  data: TaktData,
  rawTitle: string,
  now: number,
  makeTaskId: IdFactory = () => makeId('task'),
): TaktData {
  const title = normalizeTaskTitle(rawTitle)
  if (!title) return data
  const task: Task = {
    id: makeTaskId(),
    title,
    done: false,
    completedFocuses: 0,
    createdAt: now,
  }
  return { ...data, tasks: [...data.tasks, task] }
}

/** Повторное нажатие на выбранную задачу снимает выбор. */
export function toggleTaskSelection(data: TaktData, taskId: string): TaktData {
  const task = data.tasks.find((item) => item.id === taskId)
  if (!task || task.done) return data
  return { ...data, activeTaskId: data.activeTaskId === taskId ? null : taskId }
}

/** Явный выбор задачи; null — работать без задачи. */
export function selectTask(data: TaktData, taskId: string | null): TaktData {
  if (taskId === null) return data.activeTaskId === null ? data : { ...data, activeTaskId: null }
  const task = data.tasks.find((item) => item.id === taskId)
  if (!task || task.done) return data
  return { ...data, activeTaskId: taskId }
}

export function toggleTaskDone(data: TaktData, taskId: string): TaktData {
  const target = data.tasks.find((task) => task.id === taskId)
  if (!target) return data
  const willBeDone = !target.done
  const tasks = data.tasks.map((task) =>
    task.id === taskId ? { ...task, done: willBeDone } : task,
  )
  // Завершённую задачу нельзя держать выбранной для будущих фокусов.
  // Текущая сессия сохраняет свой снимок sessionTask и продолжится как обычно.
  const activeTaskId = willBeDone && data.activeTaskId === taskId ? null : data.activeTaskId
  return { ...data, tasks, activeTaskId }
}

export function renameTask(data: TaktData, taskId: string, rawTitle: string): TaktData {
  const title = normalizeTaskTitle(rawTitle)
  const target = data.tasks.find((task) => task.id === taskId)
  if (!target || !title || title === target.title) return data
  const tasks = data.tasks.map((task) => (task.id === taskId ? { ...task, title } : task))
  // Активная сессия привязана к задаче, поэтому её подпись тоже обновляется.
  const timer =
    data.timer.sessionTask?.id === taskId
      ? { ...data.timer, sessionTask: { id: taskId, title } }
      : data.timer
  return { ...data, tasks, timer }
}

export function deleteTask(data: TaktData, taskId: string): TaktData {
  if (!data.tasks.some((task) => task.id === taskId)) return data
  return {
    ...data,
    tasks: data.tasks.filter((task) => task.id !== taskId),
    activeTaskId: data.activeTaskId === taskId ? null : data.activeTaskId,
    // Снимок sessionTask не трогаем: идущий фокус всё ещё завершится в историю с названием.
  }
}
