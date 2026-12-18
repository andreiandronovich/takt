import { describe, expect, it } from 'vitest'
import { addTask, createInitialData, reconcileExpired, selectTask } from './store'
import { DEFAULT_SETTINGS } from './settings'
import { STORAGE_KEY, loadTaktData, saveTaktData } from './storage'
import { pauseTimer, startTimer } from './timer'
import type { TaktData } from './types'

const MIN = 60_000
const T0 = new Date(2026, 11, 18, 10, 0).getTime()

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
    dump: () => Object.fromEntries(map),
  }
}

function startAt(data: TaktData, now: number): TaktData {
  return {
    ...data,
    timer: startTimer(data.timer, data.tasks, data.activeTaskId, data.settings, now),
  }
}

describe('сохранение в localStorage', () => {
  it('пустое хранилище даёт чистый старт без задач и истории', () => {
    const data = loadTaktData(memoryStorage(), T0)
    expect(data).toEqual(createInitialData())
  })

  it('пишет и читает по ключу takt:state:v1: настройки, задачи, выбор и историю', () => {
    let data = addTask(createInitialData({ ...DEFAULT_SETTINGS, focusMinutes: 30, autoStartBreak: true }), 'Задача', T0)
    data = selectTask(data, data.tasks[0].id)
    data = startAt(data, T0)
    const finished = reconcileExpired(data, data.timer.endsAt as number).data
    const storage = memoryStorage()
    expect(saveTaktData(finished, storage)).toBe(true)
    expect(Object.keys(storage.dump())).toEqual([STORAGE_KEY])
    expect(STORAGE_KEY).toBe('takt:state:v1')
    expect(loadTaktData(storage, T0 + 40 * MIN)).toEqual(finished)
  })

  it('идёт отсчёт после перезагрузки: сохранённый дедлайн не сдвигается, остаток считается от нового now', () => {
    const data = startAt(createInitialData(), T0)
    const storage = memoryStorage()
    saveTaktData(data, storage)
    const loaded = loadTaktData(storage, T0 + 7 * MIN)
    expect(loaded.timer).toMatchObject({
      status: 'running',
      endsAt: T0 + 25 * MIN,
      durationMs: 25 * MIN,
      startedAt: T0,
      sessionId: data.timer.sessionId,
    })
    // Остаток не хранится как истина для running, а выводится из абсолютного времени.
    expect(loaded.timer.remainingMs).toBe(25 * MIN)
    expect(Math.max(0, (loaded.timer.endsAt as number) - (T0 + 7 * MIN))).toBe(18 * MIN)
  })

  it('пауза переживает перезагрузку и не теряет остаток при длительном отсутствии', () => {
    const started = startAt(createInitialData(), T0)
    const paused = {
      ...started,
      timer: pauseTimer(started.timer, T0 + 9 * MIN + 500),
    }
    const storage = memoryStorage()
    saveTaktData(paused, storage)
    const loaded = loadTaktData(storage, T0 + 300 * MIN)
    expect(loaded.timer).toMatchObject({
      status: 'paused',
      endsAt: null,
      remainingMs: 25 * MIN - 9 * MIN - 500,
      durationMs: 25 * MIN,
      sessionTask: null,
    })
    expect(reconcileExpired(loaded, T0 + 400 * MIN, { allowAutoStart: true }).completion).toBeNull()
  })

  it('фаза, истёкшая при закрытой вкладке, засчитывается один раз; после повторного сохранения и загрузки — снова ноль новых записей', () => {
    const settings = { ...DEFAULT_SETTINGS, autoStartFocus: true, autoStartBreak: true }
    let data = addTask(createInitialData(settings), 'Собрать отчёт', T0)
    data = selectTask(data, data.tasks[0].id)
    data = startAt(data, T0)
    const storage = memoryStorage()
    saveTaktData(data, storage)

    const firstOpen = loadTaktData(storage, T0 + 120 * MIN)
    const first = reconcileExpired(firstOpen, T0 + 120 * MIN, { allowAutoStart: false })
    expect(first.data.history).toHaveLength(1)
    expect(first.data.history[0]).toMatchObject({
      taskTitle: 'Собрать отчёт',
      durationMinutes: 25,
      completedAt: T0 + 25 * MIN,
    })
    expect(first.data.timer).toMatchObject({ phase: 'short', status: 'idle' })
    expect(first.data.tasks[0].completedFocuses).toBe(1)
    saveTaktData(first.data, storage)

    const secondOpen = loadTaktData(storage, T0 + 180 * MIN)
    const second = reconcileExpired(secondOpen, T0 + 180 * MIN, { allowAutoStart: true })
    expect(second.completion).toBeNull()
    expect(second.data.history).toHaveLength(1)
    expect(second.data.tasks[0].completedFocuses).toBe(1)
  })

  it('прошедшая фаза на паузе не считается завершённой', () => {
    const started = startAt(createInitialData(), T0)
    const paused = { ...started, timer: pauseTimer(started.timer, T0 + 5 * MIN) }
    const storage = memoryStorage()
    saveTaktData(paused, storage)
    const loaded = loadTaktData(storage, T0 + 500 * MIN)
    const result = reconcileExpired(loaded, T0 + 500 * MIN, { allowAutoStart: true })
    expect(result.completion).toBeNull()
    expect(result.data.history).toHaveLength(0)
    expect(result.data.timer.status).toBe('paused')
  })

  it('повреждённые данные не роняют приложение', () => {
    for (const raw of ['{ошибка', 'не json', 'null', '[]', '42', '"строка"', '{}']) {
      const data = loadTaktData(memoryStorage({ [STORAGE_KEY]: raw }), T0)
      expect(data.history).toEqual([])
      expect(data.tasks).toEqual([])
      expect(data.timer.status).toBe('idle')
      expect(data.settings.focusMinutes).toBe(25)
    }
  })

  it('некорректные поля корректируются, а не попадают в состояние как есть', () => {
    const raw = JSON.stringify({
      version: 1,
      settings: {
        focusMinutes: 500,
        shortMinutes: -5,
        longMinutes: 'abc',
        cycleSize: 3.4,
        autoStartBreak: 'да',
        volume: 300,
        theme: 'neon',
      },
      tasks: [
        { id: 'a', title: '  Первая  ', done: false, completedFocuses: -8, createdAt: 10 },
        { id: 'a', title: 'Дубликат', done: false, completedFocuses: 0, createdAt: 10 },
        { id: 'b', title: '  ', done: false, completedFocuses: 0, createdAt: 10 },
        { id: '', title: 'Без id', done: false, completedFocuses: 0, createdAt: 10 },
        { id: 'c', title: 'Готово', done: true, completedFocuses: 2, createdAt: 20 },
        null,
      ],
      activeTaskId: 'c',
      history: [
        { id: 'h1', startedAt: 100, completedAt: 600, phase: 'focus', taskTitle: 'Первая', durationMinutes: 25 },
        { id: 'h2', completedAt: 700, phase: 'short', durationMinutes: 5 },
        { id: 'h3', completedAt: 'плохо', phase: 'focus', durationMinutes: 25 },
        'мусор',
      ],
      timer: { phase: 'фокус', status: 'running', endsAt: 'не число', cycleDone: 999 },
    })
    const data = loadTaktData(memoryStorage({ [STORAGE_KEY]: raw }), T0)
    expect(data.settings).toMatchObject({
      focusMinutes: 120,
      shortMinutes: 1,
      longMinutes: 15,
      cycleSize: 3,
      autoStartBreak: false,
      volume: 100,
      theme: 'system',
    })
    expect(data.tasks.map((task) => task.title)).toEqual(['Первая', 'Готово'])
    expect(data.tasks[0].completedFocuses).toBe(0)
    expect(data.activeTaskId).toBeNull()
    expect(data.history).toHaveLength(1)
    expect(data.history[0]).toMatchObject({ id: 'h1', taskTitle: 'Первая', durationMinutes: 25 })
    // running без корректного абсолютного дедлайна не может продолжаться.
    expect(data.timer).toMatchObject({ phase: 'focus', status: 'idle', durationMs: 120 * MIN })
  })

  it('сохранённый идущий таймер с задачей и настройками восстанавливает снимок задачи', () => {
    let data = addTask(createInitialData({ ...DEFAULT_SETTINGS, focusMinutes: 12, soundEnabled: false, volume: 70 }), 'Задача', T0)
    data = selectTask(data, data.tasks[0].id)
    data = startAt(data, T0)
    const storage = memoryStorage()
    saveTaktData(data, storage)
    const loaded = loadTaktData(storage, T0 + MIN)
    expect(loaded.timer.sessionTask).toEqual({ id: data.tasks[0].id, title: 'Задача' })
    expect(loaded.timer.durationMs).toBe(12 * MIN)
    expect(loaded.settings).toMatchObject({ focusMinutes: 12, soundEnabled: false, volume: 70 })
    expect(loaded.activeTaskId).toBe(data.tasks[0].id)
  })

  it('ошибки localStorage не приводят к падению', () => {
    const brokenGet = { getItem: () => { throw new Error('доступ запрещён') } }
    expect(loadTaktData(brokenGet, T0)).toEqual(createInitialData())
    const brokenSet = { setItem: () => { throw new Error('переполнено') } }
    expect(saveTaktData(createInitialData(), brokenSet)).toBe(false)
    expect(loadTaktData(null, T0)).toEqual(createInitialData())
    expect(saveTaktData(createInitialData(), null)).toBe(false)
  })
})
