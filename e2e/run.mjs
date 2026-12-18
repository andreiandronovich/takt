import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const STORAGE_KEY = 'takt:state:v1'
const T0 = new Date('2026-12-18T08:00:00.000Z') // 11:00 в Минске
const HOUR = 60 * 60 * 1000
const SHOTS = process.env.TAKT_E2E_SHOTS || ''

function findBrowser() {
  const candidates = [
    process.env.TAKT_BROWSER,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean)
  const found = candidates.find((candidate) => existsSync(candidate))
  if (!found) {
    throw new Error('Не найден Chromium-браузер. Укажите путь в переменной TAKT_BROWSER.')
  }
  return found
}

async function serverIsUp(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1000) })
    return response.ok
  } catch {
    return false
  }
}

async function waitForServer(url) {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    if (await serverIsUp(url)) return
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error(`Production-сервер не ответил по адресу ${url}`)
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Небольшое ожидание условия в реальном времени Node, независимое от подменённых часов страницы. */
async function until(check, description, timeout = 6000) {
  const deadline = Date.now() + timeout
  let lastError
  while (Date.now() < deadline) {
    try {
      const value = await check()
      if (value) return value
    } catch (error) {
      lastError = error
    }
    await sleep(25)
  }
  throw new Error(`Не дождались: ${description}${lastError ? ` (${lastError.message})` : ''}`)
}

function attachDiagnostics(page, bucket) {
  page.on('pageerror', (error) => bucket.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error') bucket.push(`console.error: ${message.text()}`)
  })
}

async function openApp(browser, baseURL, options = {}) {
  const context = await browser.newContext({
    viewport: options.viewport ?? { width: 1440, height: 1000 },
    locale: 'ru-RU',
    timezoneId: 'Europe/Minsk',
    colorScheme: options.colorScheme ?? 'light',
    reducedMotion: options.reducedMotion ?? 'no-preference',
    acceptDownloads: options.acceptDownloads ?? false,
    deviceScaleFactor: options.deviceScaleFactor ?? 1,
    hasTouch: options.hasTouch ?? false,
    isMobile: options.isMobile ?? false,
  })
  for (const entry of options.initScripts ?? []) {
    await context.addInitScript(entry.fn, entry.arg)
  }
  const errors = []
  let page = await context.newPage()
  attachDiagnostics(page, errors)
  if (options.time !== null) await page.clock.install({ time: options.time ?? T0 })
  await gotoApp(page, options.url ?? baseURL)
  return { context, page, errors }
}

async function gotoApp(page, url) {
  await page.goto(url, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
}

async function replacePage(context, oldPage, errors, url, time) {
  await oldPage.close()
  const page = await context.newPage()
  attachDiagnostics(page, errors)
  if (time !== undefined) await page.clock.install({ time })
  await gotoApp(page, url)
  return page
}

async function snapshot(page, name, fullPage = false) {
  if (!SHOTS) return
  await mkdir(SHOTS, { recursive: true })
  await page.screenshot({ path: path.join(SHOTS, name), fullPage, animations: 'disabled' })
}

async function saved(page) {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : null
  }, STORAGE_KEY)
}

async function waitSaved(page, predicate, description) {
  return until(async () => {
    const data = await saved(page)
    return data && predicate(data) ? data : null
  }, description)
}

async function dial(page) {
  return {
    time: (await page.locator('.dial__time-text').innerText()).trim(),
    status: (await page.locator('.dial__status').innerText()).trim(),
    // CSS показывает название прописными; проверяем сам текст режима без зависимости от оформления.
    phase: ((await page.locator('.dial__phase').textContent()) ?? '').trim(),
    title: await page.title(),
    primary: (await page.locator('.button--primary span').innerText()).trim(),
    caption: (await page.locator('.round-info__caption').innerText()).trim(),
  }
}

async function primary(page) {
  return (await page.locator('.button--primary span').innerText()).trim()
}

async function taskMetaTexts(page) {
  return (await page.locator('.task__meta').allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim())
}

async function blurActive(page) {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  })
}

async function clickPrimary(page) {
  await page.locator('.button--primary').click()
}

function parseClock(value) {
  const [minutes, seconds] = value.split(':').map(Number)
  return minutes * 60 + seconds
}

function assertClockNear(display, remainingMs, toleranceSec = 1) {
  const expected = Math.max(0, Math.ceil(remainingMs / 1000))
  const actual = parseClock(display)
  assert.ok(
    Math.abs(actual - expected) <= toleranceSec,
    `Часы ${display} не совпадают с остатком ${remainingMs} мс (ожидалось около ${expected} с)`,
  )
}

/** Прокручивает подменённые часы за абсолютный endsAt и даёт интервалу сработать. */
async function reachRunningEnd(page, extraMs = 500) {
  const state = await saved(page)
  assert.equal(state.timer.status, 'running', 'Ожидался запущенный таймер')
  const now = await page.evaluate(() => Date.now())
  const delta = Math.max(1, state.timer.endsAt - now + extraMs)
  await page.clock.fastForward(delta)
}

async function setStepper(dialog, label, value) {
  const input = dialog.getByLabel(label, { exact: true })
  await input.fill(String(value))
  await input.press('Enter')
}

async function switchByLabel(dialog, label) {
  return dialog.getByRole('switch', { name: label, exact: true })
}

async function noOverflow(page, label) {
  const metrics = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    docWidth: document.documentElement.scrollWidth,
    bodyWidth: document.body.scrollWidth,
  }))
  assert.ok(
    metrics.docWidth <= metrics.innerWidth && metrics.bodyWidth <= metrics.innerWidth,
    `${label}: горизонтальная прокрутка ${JSON.stringify(metrics)}`,
  )
}

// ---------------------------------------------------------------------------
// 1. Первый экран, темы, доступность, reduced motion
// ---------------------------------------------------------------------------
async function testInterface(ctx) {
  const { context, page, errors } = await openApp(ctx.browser, ctx.baseURL)
  try {
    let view = await dial(page)
    assert.deepEqual(
      { time: view.time, phase: view.phase, status: view.status, primary: view.primary, title: view.title, caption: view.caption },
      {
        time: '25:00',
        phase: 'Фокус',
        status: 'Готов к старту',
        primary: 'Начать',
        title: '25:00 · Фокус — Такт',
        caption: 'Фокус 1 из 4',
      },
    )
    assert.equal((await page.locator('.session__task-title').innerText()).trim(), 'Без задачи')
    assert.equal(await page.locator('.round-dot').count(), 4)
    assert.equal(await page.locator('.round-dot--current').count(), 1)
    assert.equal(await page.locator('.round-dot--done').count(), 0)
    assert.equal(await page.locator('.dial__tick').count(), 60)
    assert.equal(await page.locator('.dial__tick--major').count(), 12)
    assert.equal(await page.locator('.task').count(), 0)
    assert.ok((await page.locator('.tasks-empty__title').innerText()).includes('Пока ни одной задачи'))
    assert.equal(await page.getByRole('button', { name: 'Проверить', exact: false }).count(), 0)
    const typography = await page.evaluate(() => {
      const el = document.querySelector('.dial__time-text')
      const style = getComputedStyle(el)
      return {
        variant: style.fontVariantNumeric,
        family: style.fontFamily,
        weight: style.fontWeight,
        monoRegistered: document.fonts.check('400 16px "IBM Plex Mono"'),
        // У IBM Plex Mono отдельные статические файлы для 400 и 500: жирные цифры должны быть загружены.
        mono500Loaded: [...document.fonts].some(
          (face) => face.family.replace(/["']/g, '') === 'IBM Plex Mono' && face.weight === '500' && face.status === 'loaded',
        ),
        sansLoaded: document.fonts.check('500 16px "Golos Text Variable"', 'Такт 25:00'),
      }
    })
    assert.ok(typography.variant.includes('tabular-nums'), 'У цифр таймера должна быть табличная ширина')
    assert.ok(typography.family.includes('IBM Plex Mono'))
    assert.ok(typography.weight === '500', 'Цифры таймера набраны весом 500')
    assert.ok(typography.monoRegistered && typography.mono500Loaded && typography.sansLoaded, 'Локальные шрифты должны загрузиться')
    const initial = await waitSaved(page, (data) => data.history.length === 0 && data.tasks.length === 0, 'чистое начальное состояние')
    assert.equal(initial.settings.theme, 'system')
    assert.deepEqual(initial.history, [], 'Не должно быть демоданных истории')
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light')
    const lightColors = await page.evaluate(() => ({
      bg: getComputedStyle(document.body).backgroundColor,
      ink: getComputedStyle(document.body).color,
    }))
    await snapshot(page, 'desktop-light-empty.png')

    // Видимый фокус при клавиатурной навигации с самого начала работы с Tab.
    await page.keyboard.press('Tab')
    const focus = await page.evaluate(() => {
      const el = document.activeElement
      const style = getComputedStyle(el)
      return {
        className: el.className,
        visible: el.matches(':focus-visible'),
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
      }
    })
    assert.ok(String(focus.className).includes('skip-link'), `Первым по Tab должен быть skip-link, получено ${focus.className}`)
    assert.ok(focus.visible && focus.outlineStyle !== 'none' && focus.outlineWidth !== '0px', `Фокус невидим: ${JSON.stringify(focus)}`)

    // Настройки открываются отдельно; смена темы, системная тема, закрытие по Esc.
    const opener = page.locator('.topbar__link', { hasText: 'Настройки' })
    await opener.click()
    const dialog = page.getByRole('dialog', { name: 'Настройки' })
    await dialog.waitFor()
    const themeGroup = dialog.getByRole('group', { name: 'Оформление' })
    for (const name of ['Светлая', 'Тёмная', 'Системная']) {
      assert.equal(await themeGroup.getByRole('button', { name, exact: true }).count(), 1)
    }
    assert.equal(await themeGroup.getByRole('button', { name: 'Системная', exact: true }).getAttribute('aria-pressed'), 'true')
    await themeGroup.getByRole('button', { name: 'Тёмная', exact: true }).click()
    await until(async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark', 'тёмная тема')
    assert.equal(await themeGroup.getByRole('button', { name: 'Тёмная', exact: true }).getAttribute('aria-pressed'), 'true')
    await waitSaved(page, (data) => data.settings.theme === 'dark', 'сохранение тёмной темы')
    await snapshot(page, 'desktop-settings-dark.png')
    const darkColors = await page.evaluate(() => ({
      bg: getComputedStyle(document.body).backgroundColor,
      ink: getComputedStyle(document.body).color,
    }))
    assert.notEqual(darkColors.bg, lightColors.bg)
    assert.notEqual(darkColors.ink, lightColors.ink)

    await themeGroup.getByRole('button', { name: 'Светлая', exact: true }).click()
    await until(async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === 'light', 'светлая тема')
    await themeGroup.getByRole('button', { name: 'Системная', exact: true }).click()
    await page.emulateMedia({ colorScheme: 'dark' })
    await until(async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark', 'системная тёмная тема')
    await page.emulateMedia({ colorScheme: 'light' })
    await until(async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === 'light', 'системная светлая тема')

    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    await until(() => page.evaluate(() => document.activeElement?.textContent?.includes('Настройки')), 'возврат фокуса на кнопку настроек')

    await page.locator('.brand').click()
    await page.emulateMedia({ colorScheme: 'dark' })
    await until(async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark', 'тёмная системная тема для снимка')
    await snapshot(page, 'desktop-dark-empty.png')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }

  const reduced = await openApp(ctx.browser, ctx.baseURL, { reducedMotion: 'reduce' })
  try {
    const motion = await reduced.page.evaluate(() => ({
      buttonTransition: getComputedStyle(document.querySelector('.button')).transitionDuration,
      arcTransition: getComputedStyle(document.querySelector('.dial__arc')).transitionDuration,
    }))
    assert.match(motion.buttonTransition, /^0s(, 0s)*$/)
    assert.match(motion.arcTransition, /^0s(, 0s)*$/)
    await reduced.page.locator('.topbar__link', { hasText: 'Настройки' }).click()
    await reduced.page.getByRole('dialog').waitFor()
    const animationName = await reduced.page.locator('.drawer').evaluate((el) => getComputedStyle(el).animationName)
    assert.equal(animationName, 'none')
    assert.deepEqual(reduced.errors, [])
  } finally {
    await reduced.context.close()
  }
}

// ---------------------------------------------------------------------------
// 2. Старт, пауза, продолжение, сброс
// ---------------------------------------------------------------------------
async function testStartPauseReset(ctx) {
  const { context, page, errors } = await openApp(ctx.browser, ctx.baseURL)
  try {
    await clickPrimary(page)
    let state = await waitSaved(page, (data) => data.timer.status === 'running', 'старт таймера')
    const pageNow = await page.evaluate(() => Date.now())
    assert.ok(state.timer.endsAt > pageNow, 'Хранится абсолютное время окончания')
    assert.equal(state.timer.endsAt - pageNow > 1_499_000, true, 'До конца запущенного фокуса почти полные 25 минут')
    assert.equal((await dial(page)).primary, 'Пауза')
    assert.equal((await dial(page)).status, 'Идёт отсчёт')
    assert.deepEqual(errors, [])

    await page.clock.fastForward(60_000)
    // CSS-переход дуги живёт на реальной шкале времени браузера, а не на подменённых часах.
    await sleep(350)
    view = await dial(page)
    assert.ok(['24:00', '23:59'].includes(view.time), `После минуты ожидалось 24:00/23:59, получено ${view.time}`)
    assert.equal(view.title, `${view.time} · Фокус — Такт`)
    assert.equal(await page.locator('.dial__arc').evaluate((el) => getComputedStyle(el).opacity), '1')
    // К этому моменту пройдено чуть больше 4% дуги: отметки 0, 1 и 2 (0/60, 1/60, 2/60) уже окрашены.
    assert.equal(await page.locator('.dial__tick--done').count(), 3)
    assert.equal(errors.length, 0)

    const beforePause = await saved(page)
    await clickPrimary(page)
    state = await waitSaved(page, (data) => data.timer.status === 'paused', 'пауза')
    assert.equal(state.timer.endsAt, null)
    assert.ok(state.timer.remainingMs > 0 && state.timer.remainingMs < beforePause.timer.durationMs)
    assert.equal((await dial(page)).primary, 'Продолжить')
    assert.equal((await dial(page)).status, 'Пауза')
    const pausedTime = (await dial(page)).time
    assertClockNear(pausedTime, state.timer.remainingMs)

    // Пока таймер на паузе, время не расходуется даже после большого прыжка часов.
    await page.clock.fastForward(120_000)
    assert.equal((await dial(page)).time, pausedTime)
    state = await saved(page)
    assert.equal(state.timer.status, 'paused')
    assert.equal(state.history.length, 0)

    const pausedAt = await page.evaluate(() => Date.now())
    await clickPrimary(page)
    state = await waitSaved(page, (data) => data.timer.status === 'running', 'продолжение')
    assert.ok(state.timer.endsAt >= pausedAt + state.timer.remainingMs, 'Новый дедлайн = момент продолжения + сохранённый остаток')
    assert.ok(state.timer.endsAt - (state.timer.startedAt + state.timer.durationMs) >= 0, 'Пауза не сгорает: дедлайн сдвинут на время паузы')
    assert.ok(state.timer.remainingMs > 23 * 60_000 && state.timer.remainingMs < 25 * 60_000, 'На паузе сохранён фактический остаток')
    assert.ok(state.timer.endsAt > pausedAt + 60_000)
    assert.equal((await dial(page)).primary, 'Пауза')

    await reachRunningEnd(page)
    state = await waitSaved(page, (data) => data.timer.status === 'idle' && data.history.length === 1, 'завершение фокуса')
    assert.equal(state.timer.phase, 'short')
    assert.equal(state.timer.durationMs, 5 * 60_000)
    assert.equal(state.timer.cycleDone, 1)
    assert.equal(state.history[0].durationMinutes, 25)
    assert.equal(state.history[0].phase, 'focus')
    view = await dial(page)
    assert.deepEqual(
      { phase: view.phase, time: view.time, status: view.status, primary: view.primary, title: view.title, caption: view.caption },
      {
        phase: 'Короткий отдых',
        time: '05:00',
        status: 'Готов к старту',
        primary: 'Начать',
        title: '05:00 · Короткий отдых — Такт',
        caption: 'Пройдено 1 из 4',
      },
    )
    assert.ok((await page.locator('.completion-note__text').innerText()).includes('Следующая фаза — короткий отдых, она готова к старту.'))
    assert.ok((await page.locator('.sr-only[role="status"]').innerText()).includes('Фокус завершён.'))

    // Сброс возвращает полную длительность, не меняя историю и круг.
    await clickPrimary(page)
    await waitSaved(page, (data) => data.timer.status === 'running' && data.timer.phase === 'short', 'старт отдыха')
    await page.clock.fastForward(60_000)
    view = await dial(page)
    assert.ok(['04:00', '03:59'].includes(view.time), `После минуты отдыха ожидалось 04:00/03:59, получено ${view.time}`)
    await page.getByRole('button', { name: 'Сбросить', exact: true }).click()
    state = await waitSaved(page, (data) => data.timer.status === 'idle' && data.timer.phase === 'short', 'сброс отдыха')
    assert.equal(state.timer.remainingMs, 5 * 60_000)
    assert.equal(state.timer.endsAt, null)
    assert.equal(state.history.length, 1)
    assert.equal(state.timer.cycleDone, 1)
    view = await dial(page)
    assert.equal(view.time, '05:00')
    assert.equal(view.primary, 'Начать')
    assert.ok((await page.locator('.sr-only[role="status"]').innerText()).includes('сброшена'))
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}

let view = null

// ---------------------------------------------------------------------------
// 3. Перезагрузка во время отсчёта и после завершения
// ---------------------------------------------------------------------------
async function testReload(ctx) {
  const { context, page, errors } = await openApp(ctx.browser, ctx.baseURL)
  try {
    await clickPrimary(page)
    const before = await waitSaved(page, (data) => data.timer.status === 'running', 'старт перед перезагрузкой')
    const endsAt = before.timer.endsAt
    const startedAt = before.timer.startedAt
    const sessionId = before.timer.sessionId
    await page.clock.fastForward(10 * 60_000)
    const beforeReload = await dial(page)
    assert.ok(['15:00', '14:59'].includes(beforeReload.time), `Ожидалось около 15:00, получено ${beforeReload.time}`)
    assert.equal(beforeReload.title, `${beforeReload.time} · Фокус — Такт`)

    await page.reload({ waitUntil: 'networkidle' })
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    let state = await saved(page)
    assert.equal(state.timer.status, 'running')
    assert.equal(state.timer.endsAt, endsAt)
    assert.equal(state.timer.startedAt, startedAt)
    assert.equal(state.timer.sessionId, sessionId)
    assert.equal(state.history.length, 0)
    const afterReload = await dial(page)
    assert.equal(afterReload.primary, 'Пауза')
    assert.ok(Math.abs(parseClock(afterReload.time) - parseClock(beforeReload.time)) <= 1)
    assert.ok(['15:00', '14:59', '14:58'].includes(afterReload.time), `После перезагрузки получено ${afterReload.time}`)

    await page.clock.fastForward(1000)
    const ticked = await dial(page)
    const diff = parseClock(afterReload.time) - parseClock(ticked.time)
    assert.ok(diff === 1 || diff === 2, `После секунды отсчёт должен уменьшиться на 1–2 с, разница ${diff}`)
    assert.equal(ticked.title, `${ticked.time} · Фокус — Такт`)

    await reachRunningEnd(page)
    state = await waitSaved(page, (data) => data.history.length === 1 && data.timer.status === 'idle', 'единственное завершение после перезагрузки')
    assert.equal(state.history[0].id, sessionId)
    assert.equal(state.timer.phase, 'short')

    await page.reload({ waitUntil: 'networkidle' })
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    state = await saved(page)
    assert.equal(state.history.length, 1, 'Повторная загрузка не должна дублировать запись')
    assert.equal(state.timer.status, 'idle')
    assert.equal(state.timer.phase, 'short')
    assert.equal(state.timer.cycleDone, 1)
    view = await dial(page)
    assert.equal(view.time, '05:00')
    assert.equal(view.primary, 'Начать')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}

// ---------------------------------------------------------------------------
// 4. Закрытая вкладка: один зачёт, ожидание старта, отсутствие догоняющих сессий
// ---------------------------------------------------------------------------
async function testClosedTab(ctx) {
  const { context, page: firstPage, errors } = await openApp(ctx.browser, ctx.baseURL)
  let page = firstPage
  try {
    await firstPage.locator('.topbar__link', { hasText: 'Настройки' }).click()
    const dialog = firstPage.getByRole('dialog', { name: 'Настройки' })
    await dialog.waitFor()
    const autoFocus = await switchByLabel(dialog, 'Автоматически начинать фокус')
    const autoBreak = await switchByLabel(dialog, 'Автоматически начинать отдых')
    assert.equal(await autoFocus.getAttribute('aria-checked'), 'false')
    assert.equal(await autoBreak.getAttribute('aria-checked'), 'false')
    await autoFocus.click()
    await autoBreak.click()
    await waitSaved(firstPage, (data) => data.settings.autoStartFocus && data.settings.autoStartBreak, 'включение обоих автозапусков')
    await firstPage.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })

    await clickPrimary(firstPage)
    const started = await waitSaved(firstPage, (data) => data.timer.status === 'running', 'старт перед закрытием вкладки')
    const endsAt = started.timer.endsAt
    // Закрываем страницу и открываем её заново через 3 часа: прошло бы несколько фаз.
    const future = endsAt + 3 * HOUR
    page = await replacePage(context, firstPage, errors, ctx.baseURL, new Date(future))
    let state = await waitSaved(page, (data) => data.timer.status === 'idle' && data.history.length === 1, 'восстановление после закрытой вкладки')
    assert.equal(state.timer.phase, 'short')
    assert.equal(state.timer.cycleDone, 1)
    assert.equal(state.timer.endsAt, null)
    assert.equal(state.timer.remainingMs, 5 * 60_000)
    assert.equal(state.history[0].completedAt, endsAt)
    assert.equal(state.history[0].durationMinutes, 25)
    assert.equal(state.settings.autoStartBreak, true)
    view = await dial(page)
    assert.equal(view.time, '05:00')
    assert.equal(view.phase, 'Короткий отдых')
    assert.equal(view.primary, 'Начать')
    assert.equal(view.status, 'Готов к старту')
    assert.ok((await page.locator('.completion-note__text').innerText()).includes('Пока вкладка была закрыта, фокус завершился.'))
    assert.ok((await page.locator('.completion-note__text').innerText()).includes('она готова к старту'))

    // Повторное открытие ещё позже ничего не досчитывает.
    const later = future + 5 * 60_000
    page = await replacePage(context, page, errors, ctx.baseURL, new Date(later))
    await sleep(100)
    state = await saved(page)
    assert.equal(state.history.length, 1)
    assert.equal(state.timer.status, 'idle')
    assert.equal(state.timer.phase, 'short')

    // Автозапуск работает для открытой вкладки: отдых → фокус.
    await clickPrimary(page)
    await waitSaved(page, (data) => data.timer.status === 'running' && data.timer.phase === 'short', 'ручной старт отдыха')
    await reachRunningEnd(page)
    state = await waitSaved(page, (data) => data.timer.phase === 'focus' && data.timer.status === 'running', 'автозапуск фокуса после отдыха')
    assert.equal(state.history.length, 1)
    assert.equal(state.timer.cycleDone, 1)
    assert.equal((await dial(page)).primary, 'Пауза')
    assert.ok((await page.locator('.completion-note__text').innerText()).includes('Автоматически начат новый фокус.'))

    // Долгое отсутствие при открытой вкладке: один поздний тик завершает фокус один раз,
    // запускает только следующий отдых от текущего момента и не догоняет цепочку.
    const beforeLateWake = await saved(page)
    const focusEndsAt = beforeLateWake.timer.endsAt
    await page.clock.fastForward(25 * 60_000 + 2 * HOUR)
    state = await waitSaved(page, (data) => data.history.length === 2 && data.timer.phase === 'short', 'один поздний тик после сна')
    assert.equal(state.history[1].completedAt, focusEndsAt)
    assert.equal(state.timer.status, 'running', 'Включённый автозапуск отдыха стартует короткий отдых')
    const now = await page.evaluate(() => Date.now())
    assert.ok(state.timer.startedAt >= focusEndsAt + 2 * HOUR - 5000, 'Новая фаза стартует от момента пробуждения, а не задним числом')
    assert.ok(state.timer.endsAt - now <= 5 * 60_000 && state.timer.endsAt > now)
    assert.equal(state.timer.cycleDone, 2)
    view = await dial(page)
    assert.equal(view.phase, 'Короткий отдых')
    assert.equal(view.primary, 'Пауза')
    assert.equal(view.status, 'Идёт отдых')
    assert.ok(['05:00', '04:59'].includes(view.time), `Новый отдых должен начинаться с полной длительности, получено ${view.time}`)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}

// ---------------------------------------------------------------------------
// 5. Независимость автозапуска фокуса и отдыха
// ---------------------------------------------------------------------------
async function testAutostartBreakOnly(ctx) {
  const { context, page, errors } = await openApp(ctx.browser, ctx.baseURL)
  try {
    await page.locator('.topbar__link', { hasText: 'Настройки' }).click()
    const dialog = page.getByRole('dialog', { name: 'Настройки' })
    await dialog.waitFor()
    const autoFocus = await switchByLabel(dialog, 'Автоматически начинать фокус')
    const autoBreak = await switchByLabel(dialog, 'Автоматически начинать отдых')
    await autoBreak.click()
    assert.equal(await autoBreak.getAttribute('aria-checked'), 'true')
    assert.equal(await autoFocus.getAttribute('aria-checked'), 'false')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })

    await clickPrimary(page)
    await waitSaved(page, (data) => data.timer.status === 'running', 'старт фокуса')
    await reachRunningEnd(page)
    let state = await waitSaved(page, (data) => data.timer.phase === 'short' && data.timer.status === 'running', 'автозапуск отдыха')
    assert.equal(state.history.length, 1)
    await reachRunningEnd(page)
    state = await waitSaved(page, (data) => data.timer.phase === 'focus' && data.timer.status === 'idle', 'фокус ждёт ручного старта')
    assert.equal(state.history.length, 1)
    assert.equal(state.timer.endsAt, null)
    assert.equal(state.timer.remainingMs, 25 * 60_000)
    assert.equal((await dial(page)).primary, 'Начать')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}

async function testAutostartFocusOnly(ctx) {
  const { context, page, errors } = await openApp(ctx.browser, ctx.baseURL)
  try {
    await page.locator('.topbar__link', { hasText: 'Настройки' }).click()
    const dialog = page.getByRole('dialog', { name: 'Настройки' })
    await dialog.waitFor()
    const autoFocus = await switchByLabel(dialog, 'Автоматически начинать фокус')
    const autoBreak = await switchByLabel(dialog, 'Автоматически начинать отдых')
    await autoFocus.click()
    assert.equal(await autoFocus.getAttribute('aria-checked'), 'true')
    assert.equal(await autoBreak.getAttribute('aria-checked'), 'false')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })

    await clickPrimary(page)
    await waitSaved(page, (data) => data.timer.status === 'running', 'старт фокуса')
    await reachRunningEnd(page)
    let state = await waitSaved(page, (data) => data.timer.phase === 'short' && data.timer.status === 'idle', 'отдых ждёт ручного старта')
    assert.equal(state.history.length, 1)
    assert.equal((await dial(page)).primary, 'Начать')
    assert.equal((await dial(page)).time, '05:00')

    await clickPrimary(page)
    await waitSaved(page, (data) => data.timer.phase === 'short' && data.timer.status === 'running', 'ручной старт отдыха')
    await reachRunningEnd(page)
    state = await waitSaved(page, (data) => data.timer.phase === 'focus' && data.timer.status === 'running', 'автозапуск фокуса после отдыха')
    assert.equal(state.history.length, 1, 'Завершение отдыха не создаёт запись истории')
    assert.equal(state.timer.cycleDone, 1)
    view = await dial(page)
    assert.equal(view.phase, 'Фокус')
    assert.equal(view.primary, 'Пауза')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}

// ---------------------------------------------------------------------------
// 6. Длинный отдых после каждых четырёх завершённых фокусов
// ---------------------------------------------------------------------------
async function testLongBreak(ctx) {
  const { context, page, errors } = await openApp(ctx.browser, ctx.baseURL)
  try {
    const addInput = page.locator('.task-add__input')
    await addInput.fill('Глубокая работа')
    await addInput.press('Enter')
    await page.getByRole('button', { name: 'Выбрать для фокуса: Глубокая работа', exact: true }).click()
    assert.equal((await page.locator('.session__task-title').innerText()).trim(), 'Глубокая работа')
    const skip = page.getByRole('button', { name: 'Пропустить', exact: true })

    for (let index = 1; index <= 4; index += 1) {
      view = await dial(page)
      assert.equal(view.phase, 'Фокус')
      assert.equal(view.caption, `Фокус ${index} из 4`)
      assert.equal(view.time, '25:00')
      assert.equal(view.primary, 'Начать')
      await clickPrimary(page)
      await waitSaved(page, (data) => data.timer.status === 'running', `старт фокуса ${index}`)
      await reachRunningEnd(page)
      const state = await waitSaved(page, (data) => data.history.length === index && data.timer.status === 'idle', `завершение фокуса ${index}`)
      assert.equal(state.timer.cycleDone, index)
      if (index < 4) {
        assert.equal(state.timer.phase, 'short')
        view = await dial(page)
        assert.equal(view.phase, 'Короткий отдых')
        assert.equal(view.time, `0${5}:00`)
        assert.equal(view.caption, `Пройдено ${index} из 4`)
        assert.equal(view.primary, 'Начать')
        await skip.click()
        await waitSaved(page, (data) => data.timer.phase === 'focus' && data.timer.status === 'idle', 'пропуск отдыха')
        assert.equal((await saved(page)).history.length, index, 'Пропуск отдыха не меняет историю')
      }
    }

    let state = await saved(page)
    assert.equal(state.history.length, 4)
    assert.deepEqual(state.history.map((entry) => entry.durationMinutes), [25, 25, 25, 25])
    assert.equal(state.history.every((entry) => entry.taskTitle === 'Глубокая работа'), true)
    assert.equal(state.tasks[0].completedFocuses, 4)
    view = await dial(page)
    assert.deepEqual(
      { phase: view.phase, time: view.time, status: view.status, primary: view.primary, title: view.title, caption: view.caption },
      {
        phase: 'Длинный отдых',
        time: '15:00',
        status: 'Готов к старту',
        primary: 'Начать',
        title: '15:00 · Длинный отдых — Такт',
        caption: 'Круг завершён · 4 из 4',
      },
    )
    assert.ok((await page.locator('.task__meta').innerText()).includes('4 фокуса'))
    assert.equal(await page.locator('.round-dot--done').count(), 4)
    assert.equal(await page.locator('.round-dot--current').count(), 0)

    // Завершённый длинный отдых обнуляет круг, но не добавляет запись истории.
    await clickPrimary(page)
    await waitSaved(page, (data) => data.timer.status === 'running' && data.timer.phase === 'long', 'старт длинного отдыха')
    await reachRunningEnd(page)
    state = await waitSaved(page, (data) => data.timer.status === 'idle' && data.timer.phase === 'focus', 'завершение длинного отдыха')
    assert.equal(state.history.length, 4)
    assert.equal(state.timer.cycleDone, 0)
    assert.equal(state.timer.remainingMs, 25 * 60_000)
    view = await dial(page)
    assert.equal(view.caption, 'Фокус 1 из 4')
    assert.equal(view.time, '25:00')
    assert.equal(view.title, '25:00 · Фокус — Такт')
    assert.equal(await page.locator('.round-dot--done').count(), 0)
    assert.equal(await page.locator('.round-dot--current').count(), 1)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}

// ---------------------------------------------------------------------------
// 7. Задачи, привязка к сессии, статистика, CSV, сохранение после перезагрузки
// ---------------------------------------------------------------------------
async function testTasksStatsCsv(ctx) {
  const { context, page, errors } = await openApp(ctx.browser, ctx.baseURL, { acceptDownloads: true })
  try {
    const addInput = page.locator('.task-add__input')
    for (const title of ['Черновик отчёта', 'Письмо клиенту', 'Позвонить клиенту']) {
      await addInput.fill(title)
      await addInput.press('Enter')
      await until(async () => (await page.locator('.task').count()) >= 1 && (await addInput.inputValue()) === '', `добавление задачи ${title}`)
    }
    assert.equal(await page.locator('.task').count(), 3)
    assert.deepEqual(await page.locator('.task__title').allInnerTexts(), ['Черновик отчёта', 'Письмо клиенту', 'Позвонить клиенту'])
    assert.deepEqual(await taskMetaTexts(page), ['0 фокусов', '0 фокусов', '0 фокусов'])
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('task-add__input')), true)

    // Переименование с проверкой пустого названия.
    await page.getByRole('button', { name: 'Переименовать задачу: Позвонить клиенту', exact: true }).click()
    const editInput = page.locator('.task__edit-input')
    await editInput.waitFor()
    assert.equal(await editInput.inputValue(), 'Позвонить клиенту')
    await editInput.fill('   ')
    await editInput.press('Enter')
    await page.locator('.task__error').waitFor()
    assert.equal((await page.locator('.task__error').innerText()).trim(), 'Название не может быть пустым.')
    await editInput.fill('Позвонить партнёру')
    await editInput.press('Enter')
    await editInput.waitFor({ state: 'detached' })
    assert.deepEqual(await page.locator('.task__title').allInnerTexts(), ['Черновик отчёта', 'Письмо клиенту', 'Позвонить партнёру'])

    // Отметка выполнения, возврат в работу, удаление и отмена удаления.
    const doneButton = page.getByRole('button', { name: 'Отметить задачу выполненной: Позвонить партнёру', exact: true })
    await doneButton.click()
    let state = await waitSaved(page, (data) => data.tasks[2].done === true, 'отметка задачи выполненной')
    assert.equal((await page.locator('.tasks-panel__summary').innerText()).trim(), '1 из 3 выполнено')
    assert.equal(await page.locator('.task').nth(2).evaluate((el) => el.classList.contains('task--done')), true)
    assert.equal(await page.getByRole('button', { name: 'Позвонить партнёру — задача выполнена', exact: true }).isDisabled(), true)
    await page.getByRole('button', { name: 'Вернуть задачу в работу: Позвонить партнёру', exact: true }).click()
    await waitSaved(page, (data) => data.tasks[2].done === false, 'возврат задачи в работу')
    await page.getByRole('button', { name: 'Отметить задачу выполненной: Позвонить партнёру', exact: true }).click()
    await waitSaved(page, (data) => data.tasks[2].done === true, 'повторная отметка задачи')

    const deleteButton = page.getByRole('button', { name: 'Удалить задачу: Позвонить партнёру', exact: true })
    await deleteButton.click()
    await until(async () => (await page.locator('.task').count()) === 2, 'удаление задачи')
    assert.ok((await page.locator('.tasks-undo').innerText()).includes('Задача «Позвонить партнёру» удалена.'))
    await page.locator('.tasks-undo__button').click()
    await until(async () => (await page.locator('.task').count()) === 3, 'отмена удаления')
    assert.equal((await saved(page)).tasks[2].done, true, 'Отмена удаления возвращает задачу вместе с отметкой')
    await deleteButton.click()
    state = await waitSaved(page, (data) => data.tasks.length === 2, 'окончательное удаление')
    assert.deepEqual(state.tasks.map((task) => task.title), ['Черновик отчёта', 'Письмо клиенту'])

    // Выбор задачи для фокуса и смена выбора во время отсчёта.
    await page.getByRole('button', { name: 'Выбрать для фокуса: Черновик отчёта', exact: true }).click()
    await waitSaved(page, (data) => data.activeTaskId === data.tasks[0].id, 'выбор первой задачи')
    assert.equal((await page.locator('.session__task-title').innerText()).trim(), 'Черновик отчёта')
    assert.ok((await page.locator('.task').nth(0).innerText()).includes('Для фокуса'))
    const taskA = state.tasks[0]
    const taskB = state.tasks[1]

    await clickPrimary(page)
    state = await waitSaved(page, (data) => data.timer.status === 'running', 'старт фокуса с задачей A')
    assert.equal(state.timer.sessionTask.id, taskA.id)
    assert.equal(state.timer.sessionTask.title, 'Черновик отчёта')
    await page.getByRole('button', { name: 'Выбрать для фокуса: Письмо клиенту', exact: true }).click()
    state = await waitSaved(page, (data) => data.activeTaskId === taskB.id, 'переключение выбранной задачи во время отсчёта')
    assert.equal(state.timer.sessionTask.id, taskA.id, 'Снимок задачи стартовавшей сессии не подменяется')
    assert.equal((await page.locator('.session__task-title').innerText()).trim(), 'Черновик отчёта')
    assert.equal((await page.locator('.session__next').innerText()).trim(), 'Следующий фокус: Письмо клиенту')
    assert.equal(await page.getByRole('button', { name: 'Снять выбор задачи: Письмо клиенту', exact: true }).getAttribute('aria-pressed'), 'true')

    await reachRunningEnd(page)
    state = await waitSaved(page, (data) => data.history.length === 1 && data.timer.status === 'idle', 'первая завершённая сессия')
    assert.equal(state.history[0].taskId, taskA.id)
    assert.equal(state.history[0].taskTitle, 'Черновик отчёта')
    assert.equal(state.tasks[0].completedFocuses, 1)
    assert.equal(state.tasks[1].completedFocuses, 0)
    assert.equal(state.timer.phase, 'short')
    await until(async () => (await page.locator('.session__next').count()) === 0, 'подсказка о следующей задаче скрыта после фокуса')
    assert.equal((await page.locator('.session__task-title').innerText()).trim(), 'Письмо клиенту')
    assert.deepEqual(await taskMetaTexts(page), ['1 фокус', 'Для фокуса 0 фокусов'])

    // Пропуск отдыха не засчитывается; следующий фокус берёт уже задачу B.
    await page.getByRole('button', { name: 'Пропустить', exact: true }).click()
    state = await waitSaved(page, (data) => data.timer.phase === 'focus' && data.timer.status === 'idle', 'пропуск короткого отдыха')
    assert.equal(state.history.length, 1)
    assert.equal(state.timer.cycleDone, 1)
    await clickPrimary(page)
    state = await waitSaved(page, (data) => data.timer.status === 'running' && data.timer.phase === 'focus', 'старт фокуса с задачей B')
    assert.equal(state.timer.sessionTask.id, taskB.id)
    assert.equal((await page.locator('.session__task-title').innerText()).trim(), 'Письмо клиенту')
    await reachRunningEnd(page)
    state = await waitSaved(page, (data) => data.history.length === 2 && data.timer.status === 'idle', 'вторая завершённая сессия')
    assert.deepEqual(state.history.map((entry) => entry.taskTitle), ['Черновик отчёта', 'Письмо клиенту'])
    assert.deepEqual(state.tasks.map((task) => task.completedFocuses), [1, 1])
    assert.equal(state.timer.cycleDone, 2)
    assert.equal(state.timer.phase, 'short')
    assert.equal(await page.locator('.session__next').count(), 0)
    await snapshot(page, 'desktop-tasks-with-history.png')

    // Сохранение задач, выбора и истории после перезагрузки.
    await page.reload({ waitUntil: 'networkidle' })
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    state = await saved(page)
    assert.deepEqual(state.tasks.map((task) => task.title), ['Черновик отчёта', 'Письмо клиенту'])
    assert.deepEqual(state.tasks.map((task) => task.completedFocuses), [1, 1])
    assert.equal(state.activeTaskId, taskB.id)
    assert.equal(state.history.length, 2)
    assert.equal(state.timer.phase, 'short')
    assert.equal(state.timer.cycleDone, 2)
    assert.deepEqual(await page.locator('.task__title').allInnerTexts(), ['Черновик отчёта', 'Письмо клиенту'])
    assert.deepEqual(await taskMetaTexts(page), ['1 фокус', 'Для фокуса 1 фокус'])
    assert.equal((await page.locator('.session__task-title').innerText()).trim(), 'Письмо клиенту')
    assert.equal(await page.getByRole('button', { name: 'Снять выбор задачи: Письмо клиенту', exact: true }).getAttribute('aria-pressed'), 'true')

    // Статистика: только завершённые фокусы, сегодняшние итоги, семь дней, история.
    await page.locator('.topbar__link', { hasText: 'Статистика' }).click()
    const dialog = page.getByRole('dialog', { name: 'Статистика' })
    await dialog.waitFor()
    assert.equal((await dialog.locator('.stats-today__caption').innerText()).trim(), '50 мин фокуса · 2 сессии')
    assert.deepEqual(
      (await dialog.locator('.stats-number__value').allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim()),
      ['50 мин', '2'],
    )
    assert.equal(await dialog.locator('.week-chart__day').count(), 7)
    const today = dialog.locator('.week-chart__day').nth(6)
    assert.ok((await today.getAttribute('aria-label')).includes('(сегодня): 50 мин, 2 сессии'))
    assert.equal((await today.locator('.week-chart__value').innerText()).trim(), '50')
    assert.equal((await today.locator('.week-chart__bar').getAttribute('data-empty')), null)
    for (let index = 0; index < 6; index += 1) {
      assert.equal(await dialog.locator('.week-chart__day').nth(index).locator('.week-chart__value').innerText(), '')
      assert.equal(await dialog.locator('.week-chart__day').nth(index).locator('.week-chart__bar').getAttribute('data-empty'), 'true')
    }
    assert.equal(await dialog.locator('.history-entry').count(), 2)
    assert.deepEqual(await dialog.locator('.history-entry__task').allInnerTexts(), ['Письмо клиенту', 'Черновик отчёта'])
    assert.deepEqual(await dialog.locator('.history-entry__duration').allInnerTexts(), ['25 мин', '25 мин'])
    assert.ok((await dialog.locator('.stats-count').innerText()).includes('2 сессии'))
    await snapshot(page, 'desktop-stats-with-history.png')

    // Экспорт CSV через настоящее скачивание браузером.
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', { name: 'Экспортировать историю в CSV', exact: true }).click(),
    ])
    assert.equal(download.suggestedFilename(), 'takt-history-2026-12-18.csv')
    const downloadPath = await download.path()
    const csv = await readFile(downloadPath, 'utf8')
    const lines = csv.split('\r\n')
    assert.equal(lines[0], 'дата,задача,длительность в минутах')
    assert.equal(lines[1], '2026-12-18 11:25,Черновик отчёта,25')
    assert.equal(lines[2], '2026-12-18 11:50,Письмо клиенту,25')
    assert.equal(csv.endsWith('\r\n'), true)
    assert.equal(lines.filter((line) => line.length > 0).length, 3)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}

// ---------------------------------------------------------------------------
// 8. Настройки: длительности со следующей фазы, границы, круг, сохранение
// ---------------------------------------------------------------------------
async function testSettingsDurations(ctx) {
  const { context, page, errors } = await openApp(ctx.browser, ctx.baseURL)
  try {
    await clickPrimary(page)
    const active = await waitSaved(page, (data) => data.timer.status === 'running', 'старт длинного фокуса')
    const originalEndsAt = active.timer.endsAt
    await page.clock.fastForward(5 * 60_000)

    await page.locator('.topbar__link', { hasText: 'Настройки' }).click()
    const dialog = page.getByRole('dialog', { name: 'Настройки' })
    await dialog.waitFor()
    const defaults = [
      ['Длительность фокуса, минут', '25'],
      ['Длительность короткого отдыха, минут', '5'],
      ['Длительность длинного отдыха, минут', '15'],
      ['Количество фокус-сессий в круге', '4'],
    ]
    for (const [label, value] of defaults) assert.equal(await dialog.getByLabel(label, { exact: true }).inputValue(), value)
    for (const [label, checked] of [
      ['Автоматически начинать фокус', 'false'],
      ['Автоматически начинать отдых', 'false'],
      ['Сигнал по окончании фазы', 'true'],
      ['Уведомления браузера', 'false'],
    ]) {
      assert.equal(await (await switchByLabel(dialog, label)).getAttribute('aria-checked'), checked)
    }
    assert.equal((await dialog.locator('.settings-volume__value').innerText()).trim(), '45%')
    assert.equal(await dialog.getByLabel('Громкость', { exact: true }).inputValue(), '45')
    const hint = await dialog.locator('.settings-hint').first().innerText()
    assert.ok(hint.includes('Новая длительность применяется со следующей фазы.'))
    assert.ok(hint.includes('не обнулится') && hint.includes('от 1 до 120 минут') && hint.includes('от 1 до 12 фокусов'))
    await snapshot(page, 'desktop-settings-light.png')

    // Меняем длительности и размер круга прямо во время идущего фокуса.
    await setStepper(dialog, 'Длительность фокуса, минут', 40)
    await setStepper(dialog, 'Длительность короткого отдыха, минут', 2)
    await setStepper(dialog, 'Длительность длинного отдыха, минут', 3)
    await setStepper(dialog, 'Количество фокус-сессий в круге', 2)
    let state = await waitSaved(
      page,
      (data) =>
        data.settings.focusMinutes === 40 &&
        data.settings.shortMinutes === 2 &&
        data.settings.longMinutes === 3 &&
        data.settings.cycleSize === 2,
      'сохранение новых настроек',
    )
    assert.equal(state.timer.status, 'running')
    assert.equal(state.timer.durationMs, 25 * 60_000, 'Активная фаза сохраняет прежнюю длительность')
    assert.ok(Math.abs(state.timer.endsAt - originalEndsAt) < 2, 'Активная фаза не обнуляется и не сдвигается')
    view = await dial(page)
    assert.ok(['20:00', '19:59'].includes(view.time), `Текущий фокус должен продолжаться с 20:00, получено ${view.time}`)
    assert.equal(view.primary, 'Пауза')

    // Границы полей: значения вне диапазона прижимаются к 1 и 120.
    await setStepper(dialog, 'Длительность короткого отдыха, минут', 0)
    state = await waitSaved(page, (data) => data.settings.shortMinutes === 1, 'нижняя граница 1 минута')
    assert.equal(await dialog.getByLabel('Длительность короткого отдыха, минут', { exact: true }).inputValue(), '1')
    await setStepper(dialog, 'Длительность короткого отдыха, минут', 999)
    state = await waitSaved(page, (data) => data.settings.shortMinutes === 120, 'верхняя граница 120 минут')
    assert.equal(await dialog.getByLabel('Длительность короткого отдыха, минут', { exact: true }).inputValue(), '120')
    await setStepper(dialog, 'Длительность короткого отдыха, минут', 2)
    await waitSaved(page, (data) => data.settings.shortMinutes === 2, 'возврат короткого отдыха к 2 минутам')
    assert.equal((await saved(page)).timer.endsAt, originalEndsAt)

    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    assert.equal(await page.locator('.round-dot').count(), 2, 'Круг перестроился на 2 фокуса')

    // Идущий 25-минутный фокус завершается со старой длительностью; короткий отдых — уже 2 минуты.
    await reachRunningEnd(page)
    state = await waitSaved(page, (data) => data.history.length === 1 && data.timer.status === 'idle', 'завершение активного фокуса')
    assert.equal(state.history[0].durationMinutes, 25, 'В историю идёт фактическая длительность активной фазы')
    assert.equal(state.timer.phase, 'short')
    assert.equal(state.timer.durationMs, 2 * 60_000)
    view = await dial(page)
    assert.equal(view.time, '02:00')
    assert.equal(view.phase, 'Короткий отдых')
    assert.equal(view.title, '02:00 · Короткий отдых — Такт')
    assert.equal(view.caption, 'Пройдено 1 из 2')

    // Меняем длительность уже идущего отдыха — он не обнуляется.
    await clickPrimary(page)
    const runningBreak = await waitSaved(page, (data) => data.timer.status === 'running' && data.timer.phase === 'short', 'старт короткого отдыха')
    await page.clock.fastForward(30_000)
    await page.locator('.topbar__link', { hasText: 'Настройки' }).click()
    const secondDialog = page.getByRole('dialog', { name: 'Настройки' })
    await secondDialog.waitFor()
    await setStepper(secondDialog, 'Длительность короткого отдыха, минут', 4)
    state = await waitSaved(page, (data) => data.settings.shortMinutes === 4, 'новая длительность короткого отдыха')
    assert.equal(state.timer.durationMs, 2 * 60_000)
    assert.ok(Math.abs(state.timer.endsAt - runningBreak.timer.endsAt) < 2)
    view = await dial(page)
    assert.ok(['01:30', '01:29'].includes(view.time), `Отдых должен продолжаться с 01:30, получено ${view.time}`)
    await page.keyboard.press('Escape')
    await secondDialog.waitFor({ state: 'detached' })
    await reachRunningEnd(page)
    state = await waitSaved(page, (data) => data.timer.phase === 'focus' && data.timer.status === 'idle', 'завершение старого отдыха')
    assert.equal(state.history.length, 1)
    assert.equal(state.timer.durationMs, 40 * 60_000, 'Следующий фокус берёт новую длительность 40 минут')
    assert.equal(state.timer.cycleDone, 1)
    view = await dial(page)
    assert.equal(view.time, '40:00')
    assert.equal(view.phase, 'Фокус')
    assert.equal(view.title, '40:00 · Фокус — Такт')
    assert.equal(view.caption, 'Фокус 2 из 2')
    assert.equal(await page.locator('.round-dot').count(), 2)
    assert.equal(await page.locator('.round-dot--done').count(), 1)

    // Второй фокус завершает круг из двух и ведёт на длинный отдых уже новой длительности.
    await clickPrimary(page)
    await waitSaved(page, (data) => data.timer.status === 'running' && data.timer.phase === 'focus', 'старт 40-минутного фокуса')
    await reachRunningEnd(page)
    state = await waitSaved(page, (data) => data.history.length === 2 && data.timer.status === 'idle', 'завершение круга из двух')
    assert.equal(state.history.map((entry) => entry.durationMinutes).join(','), '25,40')
    assert.equal(state.timer.phase, 'long')
    assert.equal(state.timer.durationMs, 3 * 60_000)
    assert.equal(state.timer.cycleDone, 2)
    view = await dial(page)
    assert.equal(view.time, '03:00')
    assert.equal(view.phase, 'Длинный отдых')
    assert.equal(view.title, '03:00 · Длинный отдых — Такт')
    assert.equal(view.caption, 'Круг завершён · 2 из 2')

    await clickPrimary(page)
    await waitSaved(page, (data) => data.timer.status === 'running' && data.timer.phase === 'long', 'старт трёхминутного отдыха')
    await reachRunningEnd(page)
    state = await waitSaved(page, (data) => data.timer.status === 'idle' && data.timer.phase === 'focus', 'завершение длинного отдыха')
    assert.equal(state.history.length, 2)
    assert.equal(state.timer.cycleDone, 0)
    assert.equal(state.timer.remainingMs, 40 * 60_000)
    assert.equal((await dial(page)).time, '40:00')

    // Все настройки и история переживают перезагрузку.
    await page.reload({ waitUntil: 'networkidle' })
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    state = await saved(page)
    assert.deepEqual(
      {
        focus: state.settings.focusMinutes,
        short: state.settings.shortMinutes,
        long: state.settings.longMinutes,
        cycle: state.settings.cycleSize,
        history: state.history.length,
      },
      { focus: 40, short: 4, long: 3, cycle: 2, history: 2 },
    )
    assert.equal((await dial(page)).time, '40:00')
    assert.equal(await page.locator('.round-dot').count(), 2)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}

// ---------------------------------------------------------------------------
// 9. Звук: громкость, выключение, проверка и вызов сигнала при завершении
// ---------------------------------------------------------------------------
const AUDIO_SPY = () => {
  window.__taktAudio = { oscillators: 0 }
  const Real = window.AudioContext || window.webkitAudioContext
  if (Real) {
    const original = Real.prototype.createOscillator
    Real.prototype.createOscillator = function patched() {
      window.__taktAudio.oscillators += 1
      return original.apply(this, arguments)
    }
  }
}

async function oscillatorCount(page) {
  return page.evaluate(() => window.__taktAudio?.oscillators ?? -1)
}

async function testSound(ctx) {
  const { context, page, errors } = await openApp(ctx.browser, ctx.baseURL, { initScripts: [{ fn: AUDIO_SPY }] })
  try {
    await page.locator('.topbar__link', { hasText: 'Настройки' }).click()
    let dialog = page.getByRole('dialog', { name: 'Настройки' })
    await dialog.waitFor()
    const volume = dialog.getByLabel('Громкость', { exact: true })
    const soundSwitch = await switchByLabel(dialog, 'Сигнал по окончании фазы')
    const feedback = dialog.locator('.settings-feedback')
    const testButton = dialog.getByRole('button', { name: 'Проверить звук', exact: true })

    // Нулевая громкость — тишина без создания осцилляторов.
    await volume.fill('0')
    await waitSaved(page, (data) => data.settings.volume === 0, 'громкость 0%')
    assert.equal((await dialog.locator('.settings-volume__value').innerText()).trim(), '0%')
    const silentStart = await oscillatorCount(page)
    await testButton.click()
    await until(async () => (await feedback.innerText()).includes('Громкость 0%'), 'сообщение о нулевой громкости')
    assert.equal(await oscillatorCount(page), silentStart)

    // Ненулевая громкость: проверка должна реально запустить Web Audio и дать обратную связь.
    await volume.fill('35')
    await waitSaved(page, (data) => data.settings.volume === 35, 'громкость 35%')
    assert.equal((await dialog.locator('.settings-volume__value').innerText()).trim(), '35%')
    const beforeTest = await oscillatorCount(page)
    const silentMessage = (await feedback.innerText()).trim()
    await testButton.click()
    const feedbackText = await until(async () => {
      const text = (await feedback.innerText()).trim()
      return text.length > 0 && text !== silentMessage ? text : null
    }, 'ответ кнопки Проверить звук')
    assert.equal(feedbackText, 'Прозвучал короткий сигнал.')
    const afterTest = await until(async () => {
      const count = await oscillatorCount(page)
      return count > beforeTest ? count : null
    }, 'создание тонов тестового сигнала')
    assert.equal(afterTest - beforeTest, 4, 'Тестовый сигнал из двух нот: основной тон и тихая октава для каждой')

    // Отключение сигнала сохраняется и подавляет звук при завершении фазы.
    await soundSwitch.click()
    await waitSaved(page, (data) => data.settings.soundEnabled === false, 'выключение сигнала')
    assert.equal(await soundSwitch.getAttribute('aria-checked'), 'false')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })

    await clickPrimary(page)
    await waitSaved(page, (data) => data.timer.status === 'running', 'старт фокуса без звука')
    const beforeSilentEnd = await oscillatorCount(page)
    await reachRunningEnd(page)
    await waitSaved(page, (data) => data.history.length === 1 && data.timer.phase === 'short', 'завершение фокуса без звука')
    await sleep(150)
    assert.equal(await oscillatorCount(page), beforeSilentEnd, 'При выключенном сигнале звук не запускается')

    // Включаем обратно и проверяем, что завершение фазы запускает короткий сигнал.
    await page.getByRole('button', { name: 'Пропустить', exact: true }).click()
    await waitSaved(page, (data) => data.timer.phase === 'focus' && data.timer.status === 'idle', 'подготовка фокуса')
    await page.locator('.topbar__link', { hasText: 'Настройки' }).click()
    dialog = page.getByRole('dialog', { name: 'Настройки' })
    await dialog.waitFor()
    const soundAgain = await switchByLabel(dialog, 'Сигнал по окончании фазы')
    await soundAgain.click()
    await waitSaved(page, (data) => data.settings.soundEnabled === true, 'повторное включение сигнала')
    assert.equal(await dialog.getByLabel('Громкость', { exact: true }).inputValue(), '35')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    await clickPrimary(page)
    await waitSaved(page, (data) => data.timer.status === 'running', 'старт фокуса со звуком')
    const beforeChime = await oscillatorCount(page)
    await reachRunningEnd(page)
    await waitSaved(page, (data) => data.history.length === 2 && data.timer.phase === 'short', 'завершение фокуса со звуком')
    const afterChime = await until(async () => {
      const count = await oscillatorCount(page)
      return count > beforeChime ? count : null
    }, 'звук при завершении фазы')
    assert.equal(afterChime - beforeChime, 6, 'Сигнал завершения фокуса: три ноты по два осциллятора')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}

// ---------------------------------------------------------------------------
// 10. Уведомления: запрос только по нажатию, отказ не ломает таймер
// ---------------------------------------------------------------------------
function notificationMock(mode) {
  window.__taktNotify = { requests: 0, shown: [] }
  class MockNotification {
    static permission = 'default'
    static requestPermission() {
      window.__taktNotify.requests += 1
      MockNotification.permission = window.__taktNotifyMode
      return Promise.resolve(window.__taktNotifyMode)
    }
    constructor(title, options) {
      window.__taktNotify.shown.push({ title, options })
      this.title = title
      this.options = options
    }
    close() {}
  }
  window.__taktNotifyMode = mode
  Object.defineProperty(window, 'Notification', { configurable: true, writable: true, value: MockNotification })
}

async function testNotificationsDenied(ctx) {
  const { context, page, errors } = await openApp(ctx.browser, ctx.baseURL, {
    initScripts: [{ fn: notificationMock, arg: 'denied' }],
  })
  try {
    await sleep(100)
    assert.equal(await page.evaluate(() => window.__taktNotify.requests), 0, 'При загрузке разрешение не запрашивается')
    await page.locator('.topbar__link', { hasText: 'Настройки' }).click()
    const dialog = page.getByRole('dialog', { name: 'Настройки' })
    await dialog.waitFor()
    const notifySwitch = await switchByLabel(dialog, 'Уведомления браузера')
    await dialog.getByText('Работают, только пока вкладка открыта. В закрытой вкладке уведомления не придут.').waitFor()
    assert.equal(await notifySwitch.getAttribute('aria-checked'), 'false')
    assert.equal(await page.evaluate(() => window.__taktNotify.requests), 0)
    await notifySwitch.click()
    const message = dialog.locator('.settings-message')
    await message.waitFor()
    assert.ok((await message.innerText()).includes('Разрешение не выдано. Таймер продолжит работать без уведомлений.'))
    assert.equal(await page.evaluate(() => window.__taktNotify.requests), 1)
    assert.equal(await notifySwitch.getAttribute('aria-checked'), 'false')
    assert.equal((await saved(page)).settings.notificationsEnabled, false)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })

    await clickPrimary(page)
    await waitSaved(page, (data) => data.timer.status === 'running', 'старт после отказа в уведомлениях')
    await reachRunningEnd(page)
    const state = await waitSaved(page, (data) => data.history.length === 1 && data.timer.phase === 'short', 'завершение фазы после отказа')
    assert.equal(state.timer.status, 'idle')
    assert.equal(await page.evaluate(() => window.__taktNotify.shown.length), 0)
    assert.equal((await dial(page)).primary, 'Начать')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}

async function testNotificationsGranted(ctx) {
  const { context, page, errors } = await openApp(ctx.browser, ctx.baseURL, {
    initScripts: [{ fn: notificationMock, arg: 'granted' }],
  })
  try {
    await page.locator('.topbar__link', { hasText: 'Настройки' }).click()
    const dialog = page.getByRole('dialog', { name: 'Настройки' })
    await dialog.waitFor()
    assert.equal(await page.evaluate(() => window.__taktNotify.requests), 0)
    const notifySwitch = await switchByLabel(dialog, 'Уведомления браузера')
    await notifySwitch.click()
    const message = dialog.locator('.settings-message')
    await message.waitFor()
    assert.ok((await message.innerText()).includes('Уведомления включены. Они приходят, только пока вкладка открыта.'))
    assert.equal(await notifySwitch.getAttribute('aria-checked'), 'true')
    assert.equal(await page.evaluate(() => window.__taktNotify.requests), 1)
    assert.equal((await saved(page)).settings.notificationsEnabled, true)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })

    await clickPrimary(page)
    await waitSaved(page, (data) => data.timer.status === 'running', 'старт с уведомлениями')
    await reachRunningEnd(page)
    await waitSaved(page, (data) => data.history.length === 1 && data.timer.phase === 'short', 'завершение с уведомлением')
    const shown = await until(async () => {
      const list = await page.evaluate(() => window.__taktNotify.shown)
      return list.length === 1 ? list : null
    }, 'одно уведомление о завершении')
    assert.equal(shown[0].title, 'Фокус завершён')
    assert.ok(shown[0].options.body.includes('25 мин фокуса позади.'))
    assert.ok(shown[0].options.body.includes('короткий отдых'))
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}

// ---------------------------------------------------------------------------
// 11. Горячие клавиши, поля ввода, интерактивные элементы и скринридер
// ---------------------------------------------------------------------------
async function testKeyboard(ctx) {
  const { context, page, errors } = await openApp(ctx.browser, ctx.baseURL)
  try {
    await page.keyboard.press('Space')
    let state = await waitSaved(page, (data) => data.timer.status === 'running', 'пробел запускает таймер')
    assert.equal((await dial(page)).primary, 'Пауза')
    await page.keyboard.press('Space')
    state = await waitSaved(page, (data) => data.timer.status === 'paused', 'пробел ставит на паузу')
    assert.equal((await dial(page)).primary, 'Продолжить')
    const remaining = state.timer.remainingMs

    // Ввод с пробелами не управляет таймером и не портит текст.
    const addInput = page.locator('.task-add__input')
    await addInput.focus()
    await page.keyboard.type('Позвонить  маме')
    assert.equal(await addInput.inputValue(), 'Позвонить  маме')
    state = await saved(page)
    assert.equal(state.timer.status, 'paused', 'Пробелы в поле ввода не должны менять состояние таймера')
    assert.equal(state.timer.remainingMs, remaining)
    await page.keyboard.press('Enter')
    await page.locator('.task__title').waitFor()
    assert.equal((await page.locator('.task__title').innerText()).trim(), 'Позвонить маме')

    // Сброс и проверка пробела на интерактивном элементе (role=tab).
    await page.getByRole('button', { name: 'Сбросить', exact: true }).click()
    await waitSaved(page, (data) => data.timer.status === 'idle', 'сброс перед проверкой вкладок')
    const shortTab = page.getByRole('tab', { name: 'Короткий отдых', exact: true })
    await shortTab.focus()
    await page.keyboard.press('Space')
    state = await waitSaved(page, (data) => data.timer.phase === 'short', 'пробел активирует выбранный интерактивный элемент')
    assert.equal(state.timer.status, 'idle', 'Пробел на вкладке не должен запускать таймер')
    view = await dial(page)
    assert.equal(view.time, '05:00')
    assert.equal(view.primary, 'Начать')

    // Скринридер: таймер не live-region, объявление меняется только при переходе фазы.
    assert.equal(await page.locator('.dial__time').getAttribute('role'), 'timer')
    assert.equal(await page.locator('.dial__time').getAttribute('aria-live'), null)
    const live = page.locator('.sr-only[role="status"]')
    await page.locator('.brand').click()
    await blurActive(page)
    await page.keyboard.press('Space')
    await waitSaved(page, (data) => data.timer.status === 'running' && data.timer.phase === 'short', 'старт отдыха пробелом')
    await page.clock.fastForward(1000)
    assert.equal((await live.innerText()).trim(), '', 'Во время отсчёта live-region молчит')
    await reachRunningEnd(page)
    await waitSaved(page, (data) => data.timer.status === 'idle' && data.timer.phase === 'focus', 'отдых завершён')
    assert.ok((await live.innerText()).includes('Отдых завершён. Фокус готов к старту.'))

    // Настройки: панель перехватывает управление, Esc закрывает, пробел внутри не запускает таймер.
    const opener = page.locator('.topbar__link', { hasText: 'Настройки' })
    await opener.click()
    let dialog = page.getByRole('dialog', { name: 'Настройки' })
    await dialog.waitFor()
    assert.equal(await page.evaluate(() => document.querySelector('.drawer').contains(document.activeElement)), true)
    await page.keyboard.press('Space')
    await sleep(100)
    assert.equal((await saved(page)).timer.status, 'idle', 'Пробел в открытой панели не управляет таймером')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    await until(() => page.evaluate(() => document.activeElement?.textContent?.includes('Настройки')), 'фокус вернулся на кнопку настроек')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}

// ---------------------------------------------------------------------------
// 12. Мобильный экран 360 px: компоновка, отсутствие перелива, размеры касания
// ---------------------------------------------------------------------------
async function testMobile(ctx) {
  const { context, page, errors } = await openApp(ctx.browser, ctx.baseURL, {
    viewport: { width: 360, height: 780 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  })
  try {
    await noOverflow(page, 'мобильный первый экран')
    let geometry = await page.evaluate(() => {
      const box = (selector) => {
        const rect = document.querySelector(selector).getBoundingClientRect()
        return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, width: rect.width, height: rect.height }
      }
      return {
        mode: box('.mode-switch'),
        dial: box('.dial'),
        controls: box('.controls'),
        session: box('.session'),
        tasks: box('.tasks-panel'),
        nav: box('.topbar__nav'),
      }
    })
    assert.ok(geometry.mode.bottom <= geometry.dial.top, 'Переключатель режима должен быть над циферблатом')
    assert.ok(geometry.dial.bottom <= geometry.controls.top, 'Кнопки должны быть под циферблатом')
    assert.ok(geometry.controls.bottom <= geometry.session.top, 'Задача и круг — под кнопками')
    assert.ok(geometry.session.bottom <= geometry.tasks.top, 'На телефоне список задач должен идти под таймером')
    assert.ok(geometry.tasks.width <= 360 && geometry.tasks.left >= 0 && geometry.tasks.right <= 360)
    assert.ok(geometry.dial.width >= 320 && geometry.dial.width <= 360)
    assert.ok(geometry.nav.right <= 360)
    await snapshot(page, 'mobile-360-empty.png', true)

    // Добавляем обычную и очень длинную задачу без пробелов, проверяем переносы.
    const addInput = page.locator('.task-add__input')
    for (const title of [
      'Подготовить квартальный отчёт',
      'Согласовать макет с командой',
      'Сверхдлинноесловобезпробеловдляпроверкипереносоввмобильнойвёрстке',
    ]) {
      await addInput.fill(title)
      await addInput.press('Enter')
      await until(async () => (await addInput.inputValue()) === '', 'добавление задачи на телефоне')
    }
    await page.getByRole('button', { name: 'Выбрать для фокуса: Подготовить квартальный отчёт', exact: true }).click()
    await waitSaved(page, (data) => data.activeTaskId === data.tasks[0].id, 'выбор задачи на телефоне')
    await noOverflow(page, 'мобильный список задач')
    await snapshot(page, 'mobile-360-tasks.png', true)

    // Размеры основных целей касания — не меньше 44×44 CSS-пикселей.
    const targets = await page.evaluate(() => {
      const selectors = [
        '.topbar__link',
        '.mode-switch__option',
        '.controls .button',
        '.task-add__button',
        '.task__actions .icon-button',
        '.task__select',
      ]
      return selectors.flatMap((selector) =>
        Array.from(document.querySelectorAll(selector)).map((el, index) => {
          const rect = el.getBoundingClientRect()
          return { selector, index, width: rect.width, height: rect.height }
        }),
      )
    })
    for (const target of targets) {
      assert.ok(
        target.width >= 44 && target.height >= 44,
        `Слишком маленькая цель касания ${target.selector}[${target.index}]: ${target.width}×${target.height}`,
      )
    }

    // Полный сценарий запуска на мобильном тапом.
    await page.locator('.button--primary').tap()
    await waitSaved(page, (data) => data.timer.status === 'running', 'старт тапом на мобильном')
    await page.clock.fastForward(61_000)
    view = await dial(page)
    assert.ok(['24:00', '23:59'].includes(view.time))
    assert.equal(view.primary, 'Пауза')
    assert.equal(view.title, `${view.time} · Фокус — Такт`)
    assert.equal((await page.locator('.session__task-title').innerText()).trim(), 'Подготовить квартальный отчёт')
    await noOverflow(page, 'мобильный запущенный таймер')
    await snapshot(page, 'mobile-360-running.png', true)

    // Боковая панель настроек на телефоне занимает экран, не создаёт горизонтальной прокрутки,
    // а её компактные элементы остаются удобными для касания.
    await page.locator('.topbar__link', { hasText: 'Настройки' }).tap()
    const dialog = page.getByRole('dialog', { name: 'Настройки' })
    await dialog.waitFor()
    await noOverflow(page, 'мобильные настройки')
    const drawer = await until(async () => {
      const box = await page.locator('.drawer').boundingBox()
      return box && box.width <= 360 && box.x >= -0.5 && box.x + box.width <= 360.5 ? box : null
    }, 'панель настроек полностью въехала в экран 360 px')
    assert.ok(drawer)
    const drawerTargets = await dialog.evaluate((root) =>
      Array.from(root.querySelectorAll('.choice, .stepper__button')).map((el) => {
        const rect = el.getBoundingClientRect()
        return { className: el.className, width: rect.width, height: rect.height }
      }),
    )
    for (const target of drawerTargets) {
      assert.ok(target.width >= 44 && target.height >= 44, `Маленькая цель в настройках: ${JSON.stringify(target)}`)
    }
    await snapshot(page, 'mobile-360-settings.png')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    assert.equal((await saved(page)).timer.status, 'running', 'Esc не должен сбрасывать таймер')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}

async function main() {
  const ownServer = !process.env.TAKT_URL
  const port = Number(process.env.TAKT_E2E_PORT || 4173)
  const baseURL = process.env.TAKT_URL || `http://127.0.0.1:${port}/`
  let server
  if (ownServer && !(await serverIsUp(baseURL))) {
    server = spawn(
      process.execPath,
      [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
      { cwd: ROOT, stdio: 'ignore' },
    )
  }
  try {
    await waitForServer(baseURL)
    const browser = await chromium.launch({ executablePath: findBrowser(), headless: true })
    const tests = [
      ['Первый экран, темы, фокус с клавиатуры и reduced motion', testInterface],
      ['Старт, пауза, продолжение и сброс', testStartPauseReset],
      ['Перезагрузка во время отсчёта и после него', testReload],
      ['Закрытая вкладка и позднее пробуждение без догоняющих сессий', testClosedTab],
      ['Автозапуск: включён только отдых', testAutostartBreakOnly],
      ['Автозапуск: включён только фокус', testAutostartFocusOnly],
      ['Длинный отдых после четырёх завершённых фокусов', testLongBreak],
      ['Задачи, привязка сессии, статистика, CSV и сохранение', testTasksStatsCsv],
      ['Настройки длительностей, границы и круг', testSettingsDurations],
      ['Звук: громкость, отключение, проверка и сигнал завершения', testSound],
      ['Уведомления: отказ не мешает таймеру', testNotificationsDenied],
      ['Уведомления: показ при разрешении и открытой вкладке', testNotificationsGranted],
      ['Горячие клавиши, поля ввода и скринридер', testKeyboard],
      ['Мобильный экран 360 px и касания', testMobile],
    ]
    const ctx = { browser, baseURL: new URL(baseURL).href }
    let failed = 0
    for (const [name, run] of tests) {
      const started = Date.now()
      try {
        await run(ctx)
        console.log(`  ✓ ${name} (${((Date.now() - started) / 1000).toFixed(1)} с)`)
      } catch (error) {
        failed += 1
        console.error(`  ✗ ${name}`)
        console.error(error?.stack || error)
      }
    }
    await browser.close()
    console.log(`\nПройдено сценариев: ${tests.length - failed} из ${tests.length}`)
    if (failed > 0) process.exitCode = 1
  } finally {
    if (server) server.kill()
  }
}

await main()
