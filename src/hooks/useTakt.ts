import { useCallback, useEffect, useRef, useState } from 'react'
import { playChime, unlockAudio } from '../lib/audio'
import { completionNotice } from '../lib/messages'
import { showPhaseNotification } from '../lib/notifications'
import { isPhase, PHASE_LABELS } from '../domain/settings'
import { loadTaktData, saveTaktData } from '../domain/storage'
import {
  addTask as addTaskToData,
  applySettings,
  reconcileExpired,
  renameTask as renameTaskInData,
  deleteTask as deleteTaskFromData,
  toggleTaskDone,
  toggleTaskSelection,
} from '../domain/store'
import {
  getProgress,
  getRemainingMs,
  resetTimer,
  selectPhase,
  skipPhase,
  toggleTimer,
} from '../domain/timer'
import type { Completion, Phase, Settings, TaktData, Task } from '../domain/types'

export interface Notice {
  text: string
  kind: 'focus' | 'break'
}

/**
 * Связывает чистое доменное ядро с React: хранит снимок, тикает по Date.now(),
 * сохраняет данные и запускает звук/уведомления по завершении фазы.
 */
export function useTakt() {
  const initialRef = useRef<{ data: TaktData; completion: Completion | null } | null>(null)
  if (initialRef.current === null) {
    const loadedAt = Date.now()
    const loaded = loadTaktData(undefined, loadedAt)
    // После перезагрузки фаза завершается, если истекла, но автозапуск не применяется.
    const reconciled = reconcileExpired(loaded, loadedAt, { allowAutoStart: false })
    initialRef.current = { data: reconciled.data, completion: reconciled.completion }
  }

  const initial = initialRef.current
  const [data, setData] = useState<TaktData>(initial.data)
  const [now, setNow] = useState<number>(() => Date.now())
  const [notice, setNotice] = useState<Notice | null>(() => {
    const completion = initial.completion
    if (!completion) return null
    return {
      text: completionNotice(completion, true),
      kind: completion.phase === 'focus' ? 'focus' : 'break',
    }
  })
  const [announcement, setAnnouncement] = useState<string>(() =>
    initial.completion ? completionNotice(initial.completion, true) : '',
  )
  const [storageOk, setStorageOk] = useState(true)
  const dataRef = useRef<TaktData>(initial.data)

  /** Все изменения проходят здесь: ref обновляется синхронно, чтобы тик не откатил действие. */
  const commit = useCallback((updater: (previous: TaktData) => TaktData): TaktData => {
    const previous = dataRef.current
    const next = updater(previous)
    if (next !== previous) {
      dataRef.current = next
      setData(next)
    }
    return next
  }, [])

  useEffect(() => {
    const ok = saveTaktData(data)
    setStorageOk((previous) => (previous === ok ? previous : ok))
  }, [data])

  /**
   * Проверяет, не истекла ли фаза. Вызывается по таймеру и при возвращении на вкладку.
   * Завершение обрабатывается синхронно и ровно один раз: после него статус уже не running.
   */
  const processNow = useCallback(() => {
    const time = Date.now()
    const result = reconcileExpired(dataRef.current, time, { allowAutoStart: true })
    if (result.completion) {
      // Сначала фиксируем новое состояние, потом запускаем побочные эффекты.
      dataRef.current = result.data
      setData(result.data)
      const completion = result.completion
      const text = completionNotice(completion, false)
      setNotice({ text, kind: completion.phase === 'focus' ? 'focus' : 'break' })
      setAnnouncement(text)
      const settings = result.data.settings
      if (settings.soundEnabled) {
        const scene = completion.phase === 'focus' ? 'focus-end' : 'break-end'
        void playChime(scene, settings.volume)
      }
      if (settings.notificationsEnabled) {
        showPhaseNotification(completion)
      }
    }
    setNow(time)
  }, [])

  useEffect(() => {
    // Остаток всегда считается из абсолютного endsAt, поэтому частота проверки не влияет на точность.
    const intervalId = window.setInterval(processNow, 250)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') processNow()
    }
    const onFocus = () => processNow()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', onFocus)
    window.addEventListener('pageshow', onFocus)
    return () => {
      window.clearInterval(intervalId)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('pageshow', onFocus)
    }
  }, [processNow])

  /** Основная кнопка и пробел: старт подготовленной фазы, пауза или продолжение. */
  const togglePrimary = useCallback(() => {
    const previous = dataRef.current
    const wasRunning = previous.timer.status === 'running'
    if (!wasRunning) unlockAudio()
    const time = Date.now()
    const next = commit((current) => {
      const timer = toggleTimer(
        current.timer,
        current.tasks,
        current.activeTaskId,
        current.settings,
        time,
      )
      return timer === current.timer ? current : { ...current, timer }
    })
    if (next !== previous) {
      setNotice(null)
      if (!wasRunning) setAnnouncement('')
    }
  }, [commit])

  const reset = useCallback(() => {
    const previous = dataRef.current
    const next = commit((current) => ({
      ...current,
      timer: resetTimer(current.timer, current.settings),
    }))
    if (next !== previous) {
      setNotice(null)
      setAnnouncement(`Фаза «${PHASE_LABELS[previous.timer.phase]}» сброшена. Таймер остановлен.`)
    }
  }, [commit])

  const skip = useCallback(() => {
    const previous = dataRef.current
    const next = commit((current) => ({
      ...current,
      timer: skipPhase(current.timer, current.settings),
    }))
    if (next !== previous) {
      setNotice(null)
      setAnnouncement(
        `Фаза «${PHASE_LABELS[previous.timer.phase]}» пропущена без записи. Выбрана фаза «${PHASE_LABELS[next.timer.phase]}».`,
      )
    }
  }, [commit])

  const changePhase = useCallback(
    (phase: Phase) => {
      if (!isPhase(phase)) return
      const previous = dataRef.current
      const timer = selectPhase(previous.timer, phase, previous.settings)
      if (timer === previous.timer) return
      commit((current) => ({ ...current, timer }))
      setNotice(null)
      setAnnouncement(`Выбран режим «${PHASE_LABELS[phase]}».`)
    },
    [commit],
  )

  const updateSettings = useCallback(
    (nextSettings: Settings) => {
      commit((current) => applySettings(current, nextSettings))
    },
    [commit],
  )

  const addTask = useCallback(
    (title: string) => {
      const time = Date.now()
      return commit((current) => addTaskToData(current, title, time))
    },
    [commit],
  )

  const toggleTaskSelectionById = useCallback(
    (taskId: string) => {
      commit((current) => toggleTaskSelection(current, taskId))
    },
    [commit],
  )

  const toggleTaskDoneById = useCallback(
    (taskId: string) => {
      commit((current) => toggleTaskDone(current, taskId))
    },
    [commit],
  )

  const renameTask = useCallback(
    (taskId: string, title: string) => {
      return commit((current) => renameTaskInData(current, taskId, title))
    },
    [commit],
  )

  const deleteTask = useCallback(
    (taskId: string) => {
      commit((current) => deleteTaskFromData(current, taskId))
    },
    [commit],
  )

  /** Возвращает удалённую задачу на прежнее место; выбор восстанавливается, если его не успели сменить. */
  const restoreDeletedTask = useCallback(
    (task: Task, index: number, wasActive: boolean) => {
      commit((current) => {
        if (current.tasks.some((item) => item.id === task.id)) return current
        const tasks = [...current.tasks]
        tasks.splice(Math.max(0, Math.min(index, tasks.length)), 0, task)
        const activeTaskId =
          wasActive && !task.done && current.activeTaskId === null ? task.id : current.activeTaskId
        return { ...current, tasks, activeTaskId }
      })
    },
    [commit],
  )

  const settings = data.settings
  const timer = data.timer
  const remainingMs = getRemainingMs(timer, now)
  const elapsedProgress = getProgress(timer, now)
  const dismissNotice = useCallback(() => setNotice(null), [])

  return {
    data,
    now,
    settings,
    tasks: data.tasks,
    activeTaskId: data.activeTaskId,
    history: data.history,
    timer,
    remainingMs,
    progress: elapsedProgress,
    storageOk,
    notice,
    announcement,
    dismissNotice,
    togglePrimary,
    reset,
    skip,
    changePhase,
    updateSettings,
    addTask,
    toggleTaskSelection: toggleTaskSelectionById,
    toggleTaskDone: toggleTaskDoneById,
    renameTask,
    deleteTask,
    restoreDeletedTask,
  }
}
