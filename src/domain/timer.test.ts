import { describe, expect, it } from 'vitest'
import {
  addTask,
  applySettings,
  createInitialData,
  deleteTask,
  reconcileExpired,
  renameTask,
  selectTask,
  toggleTaskDone,
  toggleTaskSelection,
} from './store'
import { DEFAULT_SETTINGS, PHASE_LABELS, sanitizeSettings } from './settings'
import {
  createInitialTimer,
  getProgress,
  getRemainingMs,
  pauseTimer,
  resetTimer,
  selectPhase,
  skipPhase,
  startTimer,
  toggleTimer,
} from './timer'
import type { Settings, TaktData } from './types'

const MIN = 60_000
const T0 = new Date(2026, 11, 18, 10, 0, 0).getTime()

function makeData(overrides: Partial<Settings> = {}): TaktData {
  return createInitialData({ ...DEFAULT_SETTINGS, ...overrides })
}

function startAt(data: TaktData, now: number): TaktData {
  return {
    ...data,
    timer: startTimer(data.timer, data.tasks, data.activeTaskId, data.settings, now),
  }
}

function withTasks(data: TaktData, ...titles: string[]): TaktData {
  return titles.reduce((acc, title, index) => addTask(acc, title, T0 + index), data)
}

/** Завершает текущую фазу ровно в её абсолютный дедлайн (вкладка открыта). */
function finishCurrent(data: TaktData, allowAutoStart = false) {
  expect(data.timer.status).toBe('running')
  const at = data.timer.endsAt as number
  return reconcileExpired(data, at, { allowAutoStart })
}

describe('значения по умолчанию', () => {
  it('25 / 5 / 15 минут, круг из 4 фокусов, автозапуск выключен', () => {
    expect(DEFAULT_SETTINGS.focusMinutes).toBe(25)
    expect(DEFAULT_SETTINGS.shortMinutes).toBe(5)
    expect(DEFAULT_SETTINGS.longMinutes).toBe(15)
    expect(DEFAULT_SETTINGS.cycleSize).toBe(4)
    expect(DEFAULT_SETTINGS.autoStartFocus).toBe(false)
    expect(DEFAULT_SETTINGS.autoStartBreak).toBe(false)

    const timer = createInitialTimer(DEFAULT_SETTINGS)
    expect(timer.phase).toBe('focus')
    expect(timer.status).toBe('idle')
    expect(timer.durationMs).toBe(25 * MIN)
    expect(timer.remainingMs).toBe(25 * MIN)
    expect(timer.endsAt).toBeNull()
    expect(timer.cycleDone).toBe(0)
    expect(timer.sessionTask).toBeNull()
  })

  it('каждая фаза имеет название, а не только цвет', () => {
    expect(PHASE_LABELS).toEqual({
      focus: 'Фокус',
      short: 'Короткий отдых',
      long: 'Длинный отдых',
    })
  })

  it('настройки ограничены: длительности 1–120 минут, круг 1–12', () => {
    expect(sanitizeSettings({ ...DEFAULT_SETTINGS, focusMinutes: 0 }).focusMinutes).toBe(1)
    expect(sanitizeSettings({ ...DEFAULT_SETTINGS, focusMinutes: 999 }).focusMinutes).toBe(120)
    expect(sanitizeSettings({ ...DEFAULT_SETTINGS, shortMinutes: 500 }).shortMinutes).toBe(120)
    expect(sanitizeSettings({ ...DEFAULT_SETTINGS, longMinutes: -3 }).longMinutes).toBe(1)
    expect(sanitizeSettings({ ...DEFAULT_SETTINGS, cycleSize: 0 }).cycleSize).toBe(1)
    expect(sanitizeSettings({ ...DEFAULT_SETTINGS, cycleSize: 99 }).cycleSize).toBe(12)
    expect(sanitizeSettings({ ...DEFAULT_SETTINGS, volume: 140 }).volume).toBe(100)
    expect(sanitizeSettings({ ...DEFAULT_SETTINGS, volume: -1 }).volume).toBe(0)
    expect(sanitizeSettings({ autoStartFocus: 'yes', theme: 'neon' })).toMatchObject({
      autoStartFocus: false,
      theme: 'system',
    })
  })
})

describe('старт, пауза и продолжение', () => {
  it('старт фокуса ставит абсолютный дедлайн и сразу сообщает полный остаток', () => {
    const data = startAt(makeData(), T0)
    expect(data.timer.status).toBe('running')
    expect(data.timer.endsAt).toBe(T0 + 25 * MIN)
    expect(getRemainingMs(data.timer, T0)).toBe(25 * MIN)
    expect(getRemainingMs(data.timer, T0 + 10 * MIN + 500)).toBe(15 * MIN - 500)
    expect(getProgress(data.timer, T0 + 5 * MIN)).toBeCloseTo(0.2)
  })

  it('пауза сохраняет остаток, а продолжение строит новый дедлайн от него', () => {
    const data = startAt(makeData(), T0)
    const pausedAt = T0 + 10 * MIN + 250
    const paused = pauseTimer(data.timer, pausedAt)
    expect(paused.status).toBe('paused')
    expect(paused.endsAt).toBeNull()
    expect(paused.remainingMs).toBe(15 * MIN - 250)
    expect(paused.startedAt).toBe(T0)
    expect(paused.sessionId).toBe(data.timer.sessionId)
    expect(getRemainingMs(paused, pausedAt + 99 * MIN)).toBe(15 * MIN - 250)

    const resumeAt = pausedAt + 3 * MIN
    const resumed = startTimer(paused, [], null, data.settings, resumeAt)
    expect(resumed.status).toBe('running')
    expect(resumed.endsAt).toBe(resumeAt + 15 * MIN - 250)
    expect(resumed.durationMs).toBe(25 * MIN)
    expect(resumed.sessionId).toBe(data.timer.sessionId)

    // Пауза не завершает фазу и не создаёт записи.
    const result = reconcileExpired({ ...data, timer: resumed }, resumeAt + 15 * MIN - 250)
    expect(result.data.history).toHaveLength(1)
    expect(result.data.history[0].startedAt).toBe(T0)
    expect(result.data.history[0].completedAt).toBe(resumeAt + 15 * MIN - 250)
    expect(result.data.history[0].durationMinutes).toBe(25)
  })

  it('новая пауза не перезаписывает накопленный остаток', () => {
    const started = startAt(makeData(), T0)
    const paused = pauseTimer(started.timer, T0 + 7 * MIN)
    const resumed = startTimer(paused, [], null, started.settings, T0 + 30 * MIN)
    const pausedAgain = pauseTimer(resumed, T0 + 31 * MIN)
    expect(pausedAgain.status).toBe('paused')
    expect(pausedAgain.remainingMs).toBe(17 * MIN)
    expect(getRemainingMs(pausedAgain, T0 + 500 * MIN)).toBe(17 * MIN)
  })

  it('пробел-переключатель ставит паузу и продолжает, но не трогает чужой дедлайн', () => {
    const data = startAt(makeData(), T0)
    const paused = toggleTimer(data.timer, data.tasks, null, data.settings, T0 + MIN)
    expect(paused.status).toBe('paused')
    const resumed = toggleTimer(paused, data.tasks, null, data.settings, T0 + 11 * MIN)
    expect(resumed.status).toBe('running')
    expect(resumed.endsAt).toBe(T0 + 35 * MIN)
  })

  it('нельзя поставить паузу уже после дедлайна — фазу завершает только reconcile', () => {
    const data = startAt(makeData(), T0)
    const late = T0 + 26 * MIN
    expect(pauseTimer(data.timer, late)).toBe(data.timer)
    const result = reconcileExpired(data, late)
    expect(result.completion?.phase).toBe('focus')
    expect(result.data.timer.phase).toBe('short')
    expect(result.data.timer.status).toBe('idle')
  })

  it('пауза на границе смены задачи продолжает ту же привязку', () => {
    let data = withTasks(makeData(), 'Отчёт', 'Письма')
    const first = data.tasks[0].id
    const second = data.tasks[1].id
    data = selectTask(data, first)
    data = startAt(data, T0)
    const paused = pauseTimer(data.timer, T0 + MIN)
    expect(paused.sessionTask?.id).toBe(first)

    // Пользователь сменил задачу, пока таймер стоял на паузе.
    const switched = { ...data, activeTaskId: second, timer: paused }
    const resumed = startTimer(switched.timer, switched.tasks, switched.activeTaskId, switched.settings, T0 + 2 * MIN)
    expect(resumed.sessionTask).toEqual({ id: first, title: 'Отчёт' })
  })
})

describe('сброс и пропуск', () => {
  it('сброс возвращает текущую фазу к полной длительности и ждёт «Начать»', () => {
    const data = startAt(makeData(), T0)
    const later = { ...data.settings, focusMinutes: 40 }
    const applied = applySettings(data, later)
    // Активная фаза сохраняет старую длительность, пока её не сбросили.
    expect(applied.timer.durationMs).toBe(25 * MIN)
    expect(applied.timer.endsAt).toBe(T0 + 25 * MIN)

    const reset = resetTimer(applied.timer, applied.settings)
    expect(reset.status).toBe('idle')
    expect(reset.phase).toBe('focus')
    expect(reset.durationMs).toBe(40 * MIN)
    expect(reset.remainingMs).toBe(40 * MIN)
    expect(reset.endsAt).toBeNull()
    expect(reset.sessionTask).toBeNull()
    expect(applied.tasks).toEqual(data.tasks)
    expect(applied.history).toEqual([])
  })

  it('сброс на паузе тоже не создаёт записи и не меняет круг', () => {
    let data = withTasks(makeData(), 'Отчёт')
    data = startAt(data, T0)
    const paused = { ...data, timer: pauseTimer(data.timer, T0 + 5 * MIN) }
    const resetData = { ...paused, timer: resetTimer(paused.timer, paused.settings) }
    expect(resetData.timer.status).toBe('idle')
    expect(resetData.timer.cycleDone).toBe(0)
    expect(resetData.history).toHaveLength(0)
    expect(resetData.tasks[0].completedFocuses).toBe(0)
    expect(resetData.activeTaskId).toBe(data.activeTaskId)

    const result = reconcileExpired(resetData, T0 + 100 * MIN, { allowAutoStart: true })
    expect(result.completion).toBeNull()
    expect(result.data.history).toHaveLength(0)
  })

  it('пропуск фокуса ведёт к короткому отдыху без записи, задачи и прогресса круга', () => {
    let data = withTasks(makeData(), 'Отчёт')
    data = selectTask(data, data.tasks[0].id)
    data = startAt(data, T0)
    const skipped = skipPhase(data.timer, data.settings)
    expect(skipped.phase).toBe('short')
    expect(skipped.status).toBe('idle')
    expect(skipped.cycleDone).toBe(0)
    expect(skipped.durationMs).toBe(5 * MIN)

    const after = { ...data, timer: skipped }
    const result = reconcileExpired(after, T0 + 50 * MIN, { allowAutoStart: true })
    expect(result.completion).toBeNull()
    expect(result.data.history).toHaveLength(0)
    expect(result.data.tasks[0].completedFocuses).toBe(0)
  })

  it('пропуск последнего в круге фокуса не запускает длинный отдых', () => {
    let data = makeData({ cycleSize: 2 })
    data = { ...data, timer: { ...data.timer, cycleDone: 1 } }
    data = startAt(data, T0)
    const skipped = skipPhase(data.timer, data.settings)
    expect(skipped.phase).toBe('short')
    expect(skipped.cycleDone).toBe(1)
    expect(skipped.remainingMs).toBe(5 * MIN)
  })

  it('пропуск короткого и длинного отдыха ведёт к фокусу; длинный закрывает круг', () => {
    const settings = makeData().settings
    const shortTimer = startTimer(createInitialTimer(settings), [], null, settings, T0)
    const onShort = { ...shortTimer, phase: 'short' as const, cycleDone: 2 }
    const fromShort = skipPhase(onShort, settings)
    expect(fromShort.phase).toBe('focus')
    expect(fromShort.status).toBe('idle')
    expect(fromShort.cycleDone).toBe(2)
    expect(fromShort.durationMs).toBe(25 * MIN)

    const fromLong = skipPhase({ ...shortTimer, phase: 'long', cycleDone: 4 }, settings)
    expect(fromLong.phase).toBe('focus')
    expect(fromLong.status).toBe('idle')
    expect(fromLong.cycleDone).toBe(0)
  })

  it('пропуск и ручной выбор фазы не включают автозапуск', () => {
    const data = startAt(
      makeData({ autoStartFocus: true, autoStartBreak: true }),
      T0,
    )
    const skipped = skipPhase(data.timer, data.settings)
    expect(skipped.status).toBe('idle')
    const selected = selectPhase(data.timer, 'long', data.settings)
    expect(selected.status).toBe('idle')
    expect(selected.phase).toBe('long')
    expect(selected.durationMs).toBe(15 * MIN)
  })
})

describe('ручной выбор режима', () => {
  it('переключатель готовит выбранную фазу и отменяет активную без начисления', () => {
    const data = startAt(makeData(), T0)
    const long = selectPhase(data.timer, 'long', data.settings)
    expect(long).toMatchObject({ phase: 'long', status: 'idle', durationMs: 15 * MIN })
    expect(long.cycleDone).toBe(0)
    const result = reconcileExpired({ ...data, timer: long }, T0 + 60 * MIN, { allowAutoStart: true })
    expect(result.completion).toBeNull()
    expect(result.data.history).toHaveLength(0)

    const short = selectPhase(data.timer, 'short', data.settings)
    expect(short).toMatchObject({ phase: 'short', status: 'idle', durationMs: 5 * MIN })
  })

  it('повторный выбор уже открытой фазы ничего не сбрасывает', () => {
    const data = startAt(makeData(), T0)
    expect(selectPhase(data.timer, 'focus', data.settings)).toBe(data.timer)
  })

  it('выход из длинного отдыха начинает круг заново, даже если отдых был выбран вручную', () => {
    const settings = makeData({ cycleSize: 2 }).settings
    const manualLong = createInitialTimer(settings)
    const fromLongToFocus = selectPhase({ ...manualLong, phase: 'long', cycleDone: 0 }, 'focus', settings)
    expect(fromLongToFocus.cycleDone).toBe(0)
    const fromLongToShort = selectPhase({ ...manualLong, phase: 'long', cycleDone: 2 }, 'short', settings)
    expect(fromShortNextFocus(fromLongToShort, settings)).toBe(0)
  })
})

function fromShortNextFocus(timer: ReturnType<typeof createInitialTimer>, settings: Settings): number {
  // После короткого отдыха начинается следующий фокус; если круг уже полон, он начнётся с нуля.
  const started = startTimer(timer, [], null, settings, T0)
  const finished = reconcileExpired({ ...createInitialData(settings), timer: started }, T0 + timer.durationMs)
  return finished.data.timer.cycleDone
}

describe('завершение фазы и круг', () => {
  it('завершённый фокус один раз пишется в историю и увеличивает счётчик задачи', () => {
    let data = withTasks(makeData(), 'Отчёт')
    data = selectTask(data, data.tasks[0].id)
    data = startAt(data, T0)
    const deadline = data.timer.endsAt as number
    const result = reconcileExpired(data, deadline + 20_000)
    expect(result.completion).toEqual({
      phase: 'focus',
      completedAt: deadline,
      durationMinutes: 25,
      taskTitle: 'Отчёт',
      nextPhase: 'short',
      autoStarted: false,
    })
    expect(result.data.timer).toMatchObject({
      phase: 'short',
      status: 'idle',
      durationMs: 5 * MIN,
      remainingMs: 5 * MIN,
      endsAt: null,
      cycleDone: 1,
    })
    expect(result.data.tasks[0].completedFocuses).toBe(1)
    expect(result.data.history).toHaveLength(1)
    expect(result.data.history[0]).toMatchObject({
      startedAt: T0,
      completedAt: deadline,
      taskId: data.tasks[0].id,
      taskTitle: 'Отчёт',
      durationMinutes: 25,
      phase: 'focus',
    })
  })

  it('повторная обработка того же завершения не дублирует запись', () => {
    let data = withTasks(makeData(), 'Отчёт')
    data = selectTask(data, data.tasks[0].id)
    data = startAt(data, T0)
    const deadline = data.timer.endsAt as number
    const first = reconcileExpired(data, deadline)
    const again = reconcileExpired(first.data, deadline + 5 * MIN, { allowAutoStart: true })
    const farLater = reconcileExpired(first.data, deadline + 500 * MIN, { allowAutoStart: true })
    expect(again.completion).toBeNull()
    expect(farLater.completion).toBeNull()
    expect(farLater.data.history).toHaveLength(1)
    expect(farLater.data.tasks[0].completedFocuses).toBe(1)

    // Даже если по какой-то причине пришёл старый снимок с уже записанной сессией,
    // запись и счётчик задачи не удваиваются.
    const stale = reconcileExpired({ ...first.data, timer: data.timer }, deadline)
    expect(stale.data.history).toHaveLength(1)
    expect(stale.data.tasks[0].completedFocuses).toBe(1)
  })

  it('после четырёх завершённых фокусов наступает длинный отдых, затем круг начинается заново', () => {
    let data = withTasks(makeData(), 'Глубокая работа')
    data = selectTask(data, data.tasks[0].id)
    let now = T0
    const completedPhases: string[] = []

    for (let index = 0; index < 4; index += 1) {
      data = startAt(data, now)
      expect(data.timer.phase).toBe('focus')
      let result = finishCurrent(data)
      completedPhases.push(`${result.completion?.phase}->${result.completion?.nextPhase}`)
      data = result.data
      now = (result.completion?.completedAt ?? now) + 1000

      if (index < 3) {
        expect(data.timer.phase).toBe('short')
        expect(data.timer.cycleDone).toBe(index + 1)
        data = startAt(data, now)
        result = finishCurrent(data)
        expect(result.completion?.phase).toBe('short')
        expect(result.completion?.nextPhase).toBe('focus')
        data = result.data
        now = (result.completion?.completedAt ?? now) + 1000
        expect(data.timer.cycleDone).toBe(index + 1)
        expect(data.history).toHaveLength(index + 1)
      } else {
        expect(data.timer.phase).toBe('long')
        expect(data.timer.durationMs).toBe(15 * MIN)
        expect(data.timer.cycleDone).toBe(4)
        expect(data.timer.status).toBe('idle')
      }
    }

    expect(completedPhases).toEqual([
      'focus->short',
      'focus->short',
      'focus->short',
      'focus->long',
    ])
    expect(data.tasks[0].completedFocuses).toBe(4)
    expect(data.history).toHaveLength(4)
    expect(data.history.every((entry) => entry.taskTitle === 'Глубокая работа')).toBe(true)

    // Завершаем длинный отдых: история не меняется, счётчик круга обнуляется.
    const longStart = startAt(data, now)
    const longResult = finishCurrent(longStart)
    expect(longResult.data.history).toHaveLength(4)
    expect(longResult.data.tasks[0].completedFocuses).toBe(4)
    expect(longResult.data.timer).toMatchObject({
      phase: 'focus',
      status: 'idle',
      cycleDone: 0,
      durationMs: 25 * MIN,
    })
    expect(longResult.completion?.nextPhase).toBe('focus')
  })

  it('завершённый короткий отдых не увеличивает историю и счётчик задачи', () => {
    let data = startAt(makeData(), T0)
    data = finishCurrent(data).data // фокус → короткий отдых
    expect(data.history).toHaveLength(1)
    data = startAt(data, T0 + 30 * MIN)
    const result = finishCurrent(data)
    expect(result.completion?.phase).toBe('short')
    expect(result.data.history).toHaveLength(1)
    expect(result.data.timer.phase).toBe('focus')
    expect(result.data.timer.cycleDone).toBe(1)
  })

  it('размер круга можно изменить: длинный отдых наступит после нового числа фокусов', () => {
    let data = makeData({ cycleSize: 2 })
    for (let index = 0; index < 2; index += 1) {
      data = startAt(data, T0)
      data = finishCurrent(data).data
      if (index === 0) {
        expect(data.timer.phase).toBe('short')
        data = startAt(data, T0 + 40 * MIN)
        data = finishCurrent(data).data
      }
    }
    expect(data.timer.phase).toBe('long')
    expect(data.history).toHaveLength(2)
  })

  it('круг из одного фокуса ведёт к длинному отдыху сразу', () => {
    let data = startAt(makeData({ cycleSize: 1 }), T0)
    data = finishCurrent(data).data
    expect(data.timer.phase).toBe('long')
    expect(data.timer.cycleDone).toBe(1)
  })

  it('без задачи таймер работает, история помечается как «Без задачи»', () => {
    const data = finishCurrent(startAt(makeData(), T0)).data
    expect(data.history).toHaveLength(1)
    expect(data.history[0].taskId).toBeNull()
    expect(data.history[0].taskTitle).toBeNull()
    expect(data.tasks).toEqual([])
  })

  it('несколько одновременно идущих фаз невозможно завершить дважды', () => {
    const data = startAt(makeData(), T0)
    const deadline = data.timer.endsAt as number
    const results = [
      reconcileExpired(data, deadline),
      reconcileExpired(data, deadline + 1),
    ]
    for (const result of results) expect(result.data.history).toHaveLength(1)
    expect(results[0].data.history[0].id).toBe(results[1].data.history[0].id)
  })
})

describe('автозапуск', () => {
  it('оба автозапуска выключены: после фокуса и после отдыха таймер ждёт «Начать»', () => {
    let data = startAt(makeData({ autoStartFocus: false, autoStartBreak: false }), T0)
    let result = finishCurrent(data, true)
    expect(result.completion?.autoStarted).toBe(false)
    expect(result.data.timer).toMatchObject({ phase: 'short', status: 'idle', endsAt: null })
    expect(result.data.timer.endsAt).toBeNull()

    data = startAt(result.data, T0 + 30 * MIN)
    result = finishCurrent(data, true)
    expect(result.completion?.autoStarted).toBe(false)
    expect(result.data.timer).toMatchObject({ phase: 'focus', status: 'idle', endsAt: null })
  })

  it('автозапуск отдыха запускает короткий отдых от момента обнаружения конца', () => {
    let data = startAt(makeData({ autoStartBreak: true, autoStartFocus: false }), T0)
    const deadline = data.timer.endsAt as number
    const detectedAt = deadline + 12_000
    const result = reconcileExpired(data, detectedAt, { allowAutoStart: true })
    expect(result.completion?.autoStarted).toBe(true)
    expect(result.data.history).toHaveLength(1)
    expect(result.data.history[0].completedAt).toBe(deadline)
    expect(result.data.timer).toMatchObject({
      phase: 'short',
      status: 'running',
      endsAt: detectedAt + 5 * MIN,
      startedAt: detectedAt,
      durationMs: 5 * MIN,
      cycleDone: 1,
      sessionTask: null,
    })
    expect(result.data.timer.sessionId).not.toBe(data.timer.sessionId)

    // Автозапуск фокуса независимо выключен: отдых закончился — следующий фокус ждёт.
    data = result.data
    const afterBreak = reconcileExpired(data, (data.timer.endsAt as number) + 500, {
      allowAutoStart: true,
    })
    expect(afterBreak.data.timer).toMatchObject({ phase: 'focus', status: 'idle' })
    expect(afterBreak.data.history).toHaveLength(1)
  })

  it('автозапуск фокуса независимо запускает фокус после отдыха с задачей, выбранной к тому моменту', () => {
    let data = withTasks(makeData({ autoStartFocus: true, autoStartBreak: false }), 'Старая', 'Новая')
    data = selectTask(data, data.tasks[0].id)
    data = startAt(data, T0)
    data = finishCurrent(data, true).data // отдых ждёт запуска
    expect(data.timer.status).toBe('idle')
    // Пока отдых не идёт, меняем выбранную задачу и запускаем отдых.
    data = selectTask(data, data.tasks[1].id)
    const breakStartedAt = T0 + 40 * MIN
    data = startAt(data, breakStartedAt)
    expect(data.timer.phase).toBe('short')
    expect(data.timer.sessionTask).toBeNull()

    const result = reconcileExpired(data, breakStartedAt + 5 * MIN, { allowAutoStart: true })
    expect(result.data.history).toHaveLength(1)
    expect(result.data.history[0].taskTitle).toBe('Старая')
    expect(result.data.timer).toMatchObject({
      phase: 'focus',
      status: 'running',
      startedAt: breakStartedAt + 5 * MIN,
      endsAt: breakStartedAt + 5 * MIN + 25 * MIN,
      cycleDone: 1,
    })
    expect(result.data.timer.sessionTask).toEqual({ id: data.tasks[1].id, title: 'Новая' })
  })

  it('оба автозапуска работают последовательно: фокус → отдых → фокус → длинный отдых', () => {
    let data = addTask(makeData({ autoStartFocus: true, autoStartBreak: true, cycleSize: 2 }), 'Работа', T0)
    data = selectTask(data, data.tasks[0].id)
    data = startAt(data, T0)

    // Первый фокус завершён — короткий отдых стартует сам.
    let result = reconcileExpired(data, data.timer.endsAt as number, { allowAutoStart: true })
    data = result.data
    expect(data.timer).toMatchObject({ phase: 'short', status: 'running' })
    expect(result.completion?.autoStarted).toBe(true)
    const shortStartedAt = data.timer.startedAt as number

    // Короткий отдых завершён — второй фокус стартует сам и снова с выбранной задачей.
    result = reconcileExpired(data, data.timer.endsAt as number, { allowAutoStart: true })
    data = result.data
    expect(data.timer).toMatchObject({
      phase: 'focus',
      status: 'running',
      startedAt: shortStartedAt + 5 * MIN,
      cycleDone: 1,
    })
    expect(data.timer.sessionTask?.title).toBe('Работа')
    expect(data.history).toHaveLength(1)

    // Второй фокус замыкает круг из двух — сам стартует длинный отдых.
    result = reconcileExpired(data, data.timer.endsAt as number, { allowAutoStart: true })
    data = result.data
    expect(data.timer).toMatchObject({ phase: 'long', status: 'running', cycleDone: 2 })
    expect(data.history).toHaveLength(2)
    expect(data.tasks[0].completedFocuses).toBe(2)

    // Длинный отдых завершён — автоматически начинается фокус нового круга.
    result = reconcileExpired(data, data.timer.endsAt as number, { allowAutoStart: true })
    data = result.data
    expect(data.timer).toMatchObject({ phase: 'focus', status: 'running', cycleDone: 0 })
    expect(data.history).toHaveLength(2)
    expect(data.timer.sessionTask?.title).toBe('Работа')
    expect(data.tasks[0].completedFocuses).toBe(2)
  })

  it('проснувшаяся поздно вкладка не догоняет пропущенные фазы задним числом', () => {
    const data = startAt(makeData({ autoStartBreak: true, autoStartFocus: true }), T0)
    const deadline = data.timer.endsAt as number
    const awakeAt = T0 + 10 * 60 * MIN // вкладка спала несколько часов
    const result = reconcileExpired(data, awakeAt, { allowAutoStart: true })
    expect(result.data.history).toHaveLength(1)
    expect(result.data.history[0].completedAt).toBe(deadline)
    expect(result.data.timer).toMatchObject({
      phase: 'short',
      status: 'running',
      durationMs: 5 * MIN,
      startedAt: awakeAt,
      endsAt: awakeAt + 5 * MIN,
    })
    expect(reconcileExpired(result.data, awakeAt + 1000, { allowAutoStart: true }).completion).toBeNull()
  })

  it('после перезагрузки завершённая в закрытой вкладке фаза засчитывается один раз, следующая ждёт старта', () => {
    const settings = { ...DEFAULT_SETTINGS, autoStartFocus: true, autoStartBreak: true }
    let data = withTasks(createInitialData(settings), 'Сверстать отчёт')
    data = selectTask(data, data.tasks[0].id)
    data = startAt(data, T0)
    const deadline = data.timer.endsAt as number

    // Закрыли вкладку и открыли сильно позже. При загрузке автозапуск не применяется.
    const reopened = reconcileExpired(structuredClone(data), deadline + 180 * MIN, {
      allowAutoStart: false,
    })
    expect(reopened.data.history).toHaveLength(1)
    expect(reopened.data.history[0].completedAt).toBe(deadline)
    expect(reopened.data.tasks[0].completedFocuses).toBe(1)
    expect(reopened.data.timer).toMatchObject({
      phase: 'short',
      status: 'idle',
      remainingMs: 5 * MIN,
      endsAt: null,
      cycleDone: 1,
    })
    expect(reopened.completion?.autoStarted).toBe(false)

    // Повторное открытие сохранённого уже завершённого состояния не даёт второй записи.
    const again = reconcileExpired(structuredClone(reopened.data), deadline + 181 * MIN, {
      allowAutoStart: false,
    })
    expect(again.completion).toBeNull()
    expect(again.data.history).toHaveLength(1)
    expect(again.data.tasks[0].completedFocuses).toBe(1)
  })

  it('позднее обнаружение без автозапуска тоже завершает ровно одну фазу', () => {
    let data = makeData({ autoStartBreak: false, autoStartFocus: false, cycleSize: 1 })
    data = startAt(data, T0)
    const deadline = data.timer.endsAt as number
    const result = reconcileExpired(data, deadline + 1_000_000, { allowAutoStart: true })
    expect(result.data.history).toHaveLength(1)
    expect(result.data.timer).toMatchObject({ phase: 'long', status: 'idle', endsAt: null })
  })
})

describe('настройки и активная фаза', () => {
  it('изменение длительностей не сбрасывает идущий таймер и применяется к следующей фазе', () => {
    let data = startAt(makeData(), T0)
    const original = data.timer
    data = applySettings(data, {
      ...data.settings,
      focusMinutes: 50,
      shortMinutes: 8,
      longMinutes: 20,
    })
    expect(data.timer).toEqual(original)
    expect(getRemainingMs(data.timer, T0 + 5 * MIN)).toBe(20 * MIN)

    let result = reconcileExpired(data, original.endsAt as number)
    expect(result.data.timer).toMatchObject({ phase: 'short', status: 'idle', durationMs: 8 * MIN })
    data = startAt(result.data, (original.endsAt as number) + 1000)
    result = reconcileExpired(data, data.timer.endsAt as number)
    expect(result.data.timer).toMatchObject({ phase: 'focus', status: 'idle', durationMs: 50 * MIN })
    expect(result.data.history).toHaveLength(1)
    expect(result.data.history[0].durationMinutes).toBe(25)

    data = startAt(result.data, (result.completion?.completedAt as number) + 10 * MIN)
    result = reconcileExpired(data, data.timer.endsAt as number)
    expect(result.data.timer).toMatchObject({ phase: 'short', durationMs: 8 * MIN })
    expect(result.data.history[1].durationMinutes).toBe(50)
  })

  it('изменение длительности на паузе не меняет остаток, но сброс берёт новую длительность', () => {
    let data = startAt(makeData(), T0)
    data = { ...data, timer: pauseTimer(data.timer, T0 + 7 * MIN) }
    const remainingBefore = data.timer.remainingMs
    const applied = applySettings(data, { ...data.settings, focusMinutes: 45 })
    expect(applied.timer.status).toBe('paused')
    expect(applied.timer.remainingMs).toBe(remainingBefore)
    expect(applied.timer.durationMs).toBe(25 * MIN)
    const resumed = startTimer(applied.timer, applied.tasks, null, applied.settings, T0 + 60 * MIN)
    expect(resumed.endsAt).toBe(T0 + 60 * MIN + remainingBefore)
    expect(resetTimer(applied.timer, applied.settings).durationMs).toBe(45 * MIN)
  })

  it('у подготовленной фазы новая длительность видна сразу', () => {
    const data = makeData()
    const changed = applySettings(data, { ...data.settings, focusMinutes: 35 })
    expect(changed.timer).toMatchObject({ status: 'idle', durationMs: 35 * MIN, remainingMs: 35 * MIN })
    const started = startAt(changed, T0)
    expect(started.timer.endsAt).toBe(T0 + 35 * MIN)
  })

  it('при изменении размера круга пройденные фокусы сохраняются, пока помещаются в новый круг', () => {
    let data = makeData()
    data = { ...data, timer: { ...data.timer, cycleDone: 2 } }
    const bigger = applySettings(data, { ...data.settings, cycleSize: 6 })
    expect(bigger.timer.cycleDone).toBe(2)
    const sameOrLarger = applySettings(data, { ...data.settings, cycleSize: 3 })
    expect(sameOrLarger.timer.cycleDone).toBe(2)
    const smaller = applySettings(data, { ...data.settings, cycleSize: 2 })
    expect(smaller.timer.cycleDone).toBe(0)
  })

  it('уменьшение круга на идущем фокусе не сбрасывает сам отсчёт', () => {
    let data = startAt(makeData(), T0)
    data = { ...data, timer: { ...data.timer, cycleDone: 2 } }
    const changed = applySettings(data, { ...data.settings, cycleSize: 2 })
    expect(changed.timer.status).toBe('running')
    expect(changed.timer.endsAt).toBe(data.timer.endsAt)
    expect(changed.timer.cycleDone).toBe(0)
    // Это первый фокус нового круга из двух: после него ещё короткий отдых.
    const result = reconcileExpired(changed, data.timer.endsAt as number)
    expect(result.data.timer.phase).toBe('short')
  })
})

describe('задачи и привязка сессии', () => {
  it('добавление, переименование, выбор, выполнение и удаление задач', () => {
    let data = makeData()
    data = addTask(data, '  Сделать   макет  ', T0)
    data = addTask(data, '   ', T0 + 1)
    data = addTask(data, 'Написать письмо', T0 + 2)
    expect(data.tasks.map((task) => task.title)).toEqual(['Сделать макет', 'Написать письмо'])
    const [first, second] = data.tasks

    data = toggleTaskSelection(data, first.id)
    expect(data.activeTaskId).toBe(first.id)
    data = toggleTaskSelection(data, first.id)
    expect(data.activeTaskId).toBeNull()
    data = toggleTaskSelection(data, second.id)
    expect(data.activeTaskId).toBe(second.id)

    data = renameTask(data, first.id, 'Сделать прототип')
    expect(data.tasks[0].title).toBe('Сделать прототип')
    expect(renameTask(data, first.id, '   ').tasks[0].title).toBe('Сделать прототип')

    data = toggleTaskDone(data, second.id)
    expect(data.tasks[1].done).toBe(true)
    expect(data.activeTaskId).toBeNull()
    expect(toggleTaskSelection(data, second.id).activeTaskId).toBeNull()

    data = toggleTaskDone(data, second.id)
    expect(data.tasks[1].done).toBe(false)
    // Возврат в работу не выбирает задачу автоматически.
    expect(data.activeTaskId).toBeNull()

    data = deleteTask(data, first.id)
    expect(data.tasks.map((task) => task.title)).toEqual(['Написать письмо'])
  })

  it('смена выбранной задачи во время таймера не переназначает идущий фокус', () => {
    let data = withTasks(makeData(), 'Первая', 'Вторая')
    const [first, second] = data.tasks
    data = selectTask(data, first.id)
    data = startAt(data, T0)
    data = toggleTaskSelection({ ...data, activeTaskId: first.id }, second.id)
    expect(data.activeTaskId).toBe(second.id)
    expect(data.timer.sessionTask).toEqual({ id: first.id, title: 'Первая' })

    const finished = finishCurrent(data)
    expect(finished.data.tasks[0].completedFocuses).toBe(1)
    expect(finished.data.tasks[1].completedFocuses).toBe(0)
    expect(finished.data.history[0].taskId).toBe(first.id)
    expect(finished.data.history[0].taskTitle).toBe('Первая')

    // Отдых завершается, следующий фокус стартует уже с новой выбранной задачей.
    const breakStart = startAt(finished.data, T0 + 30 * MIN)
    const breakEnd = reconcileExpired(breakStart, (breakStart.timer.endsAt as number))
    const nextFocus = startAt(breakEnd.data, T0 + 36 * MIN)
    expect(nextFocus.timer.sessionTask).toEqual({ id: second.id, title: 'Вторая' })
  })

  it('смена задачи на паузе тоже действует только со следующего фокуса', () => {
    let data = withTasks(makeData(), 'Первая', 'Вторая')
    data = selectTask(data, data.tasks[0].id)
    data = startAt(data, T0)
    data = { ...data, timer: pauseTimer(data.timer, T0 + 3 * MIN) }
    data = toggleTaskSelection(data, data.tasks[1].id)
    expect(data.timer.sessionTask?.title).toBe('Первая')
    const resumed = startTimer(data.timer, data.tasks, data.activeTaskId, data.settings, T0 + 20 * MIN)
    expect(resumed.sessionTask?.title).toBe('Первая')
    const finished = reconcileExpired({ ...data, timer: resumed }, resumed.endsAt as number)
    expect(finished.data.history[0].taskTitle).toBe('Первая')
    expect(finished.data.tasks[0].completedFocuses).toBe(1)
    expect(finished.data.tasks[1].completedFocuses).toBe(0)
  })

  it('переименование задачи во время фокуса отражается в будущей записи, удаление — нет', () => {
    let data = withTasks(makeData(), 'Черновик', 'Другая')
    data = selectTask(data, data.tasks[0].id)
    data = startAt(data, T0)
    data = renameTask(data, data.tasks[0].id, 'Чистовик')
    expect(data.timer.sessionTask?.title).toBe('Чистовик')
    let result = finishCurrent(data)
    expect(result.data.history[0].taskTitle).toBe('Чистовик')
    expect(result.data.tasks[0].completedFocuses).toBe(1)

    // Завершаем короткий отдых и начинаем второй фокус.
    const breakStarted = startAt(result.data, T0 + 26 * MIN)
    const breakFinished = finishCurrent(breakStarted).data
    data = startAt(breakFinished, T0 + 32 * MIN)
    expect(data.timer.phase).toBe('focus')

    // Удаляем задачу из списка во время отсчёта второго фокуса.
    data = deleteTask(data, data.tasks[0].id)
    expect(data.tasks.map((task) => task.title)).toEqual(['Другая'])
    expect(data.timer.sessionTask?.title).toBe('Чистовик')
    result = finishCurrent(data)
    expect(result.data.history[1].taskTitle).toBe('Чистовик')
    expect(result.data.history[1].taskId).toBe(data.timer.sessionTask?.id)
    expect(result.data.tasks).toHaveLength(1)
  })

  it('выполнение выбранной задачи во время её фокуса не отменяет засчитывание сессии', () => {
    let data = withTasks(makeData(), 'Задача')
    data = selectTask(data, data.tasks[0].id)
    data = startAt(data, T0)
    data = toggleTaskDone(data, data.tasks[0].id)
    expect(data.activeTaskId).toBeNull()
    expect(data.timer.sessionTask?.id).toBe(data.tasks[0].id)
    const result = finishCurrent(data)
    expect(result.data.history[0].taskTitle).toBe('Задача')
    expect(result.data.tasks[0]).toMatchObject({ done: true, completedFocuses: 1 })
  })

  it('завершённую задачу нельзя выбрать для нового фокуса', () => {
    let data = withTasks(makeData(), 'Готово')
    data = toggleTaskDone(data, data.tasks[0].id)
    data = toggleTaskSelection(data, data.tasks[0].id)
    expect(data.activeTaskId).toBeNull()
    const started = startAt(data, T0)
    expect(started.timer.sessionTask).toBeNull()
  })
})
