import { useEffect, useState } from 'react'
import {
  BarChart3,
  CheckCircle2,
  Coffee,
  Pause,
  Play,
  RotateCcw,
  Settings2,
  SkipForward,
  TriangleAlert,
  X,
} from 'lucide-react'
import { ModeSwitch } from './components/ModeSwitch'
import { SettingsPanel } from './components/SettingsPanel'
import { StatsPanel } from './components/StatsPanel'
import { TasksPanel } from './components/TasksPanel'
import { TimerDial } from './components/TimerDial'
import { PHASE_LABELS } from './domain/settings'
import { cycleCaption } from './domain/timer'
import { useTakt } from './hooks/useTakt'
import { useTheme } from './hooks/useTheme'
import { formatClock } from './lib/format'

type Panel = 'settings' | 'stats' | null
type ShortcutTarget = EventTarget | null

/** Пробел не перехватываем в полях, ссылках, кнопках и других интерактивных элементах. */
function isTypingOrInteractive(target: ShortcutTarget): boolean {
  if (!(target instanceof HTMLElement)) return true
  if (target.isContentEditable) return true
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'OPTION') return true
  if (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY') return true
  return Boolean(
    target.closest(
      'button, a[href], input, textarea, select, summary, [role="button"], [role="switch"], [role="tab"], [role="radio"], [role="checkbox"], [role="slider"], [contenteditable="true"]',
    ),
  )
}

function BrandMark() {
  return (
    <svg className="brand__mark" viewBox="0 0 28 28" width="28" height="28" aria-hidden="true" focusable="false">
      <circle cx="14" cy="15.5" r="8.4" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M14 10.7v4.8l3.1 2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M11.2 3.6h5.6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M22.1 6.2l1.4 1.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

export default function App() {
  const takt = useTakt()
  const {
    timer,
    settings,
    tasks,
    activeTaskId,
    notice,
    announcement,
    storageOk,
    togglePrimary,
    changePhase,
    dismissNotice,
  } = takt
  useTheme(settings.theme)
  const [panel, setPanel] = useState<Panel>(null)

  const clock = formatClock(takt.remainingMs)
  useEffect(() => {
    document.title = `${clock} · ${PHASE_LABELS[timer.phase]} — Такт`
  }, [clock, timer.phase])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' && event.key !== ' ') return
      if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
      if (panel !== null) return
      if (isTypingOrInteractive(event.target)) return
      event.preventDefault()
      togglePrimary()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [panel, togglePrimary])

  const activeTask = tasks.find((task) => task.id === activeTaskId && !task.done) ?? null
  const focusInProgress = timer.phase === 'focus' && timer.status !== 'idle'
  const boundTask = focusInProgress ? timer.sessionTask : activeTask
  const currentTaskTitle = boundTask?.title ?? null
  const nextBindingChanged =
    focusInProgress && (timer.sessionTask?.id ?? null) !== (activeTask?.id ?? null)
  const nextBindingText = activeTask ? `Следующий фокус: ${activeTask.title}` : 'Следующий фокус: без задачи'

  const primaryLabel =
    timer.status === 'running' ? 'Пауза' : timer.status === 'paused' ? 'Продолжить' : 'Начать'
  const PrimaryIcon = timer.status === 'running' ? Pause : Play

  const cycleDone = Math.min(timer.cycleDone, settings.cycleSize)
  const currentDot = timer.phase === 'focus' && cycleDone < settings.cycleSize ? cycleDone : -1
  const dots = Array.from({ length: settings.cycleSize }, (_, index) => index)

  return (
    <div className="app" data-phase={timer.phase}>
      <a className="skip-link" href="#timer-stage">
        Перейти к таймеру
      </a>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      <header className="topbar">
        <div className="brand" aria-label="Такт — помодоро-таймер">
          <BrandMark />
          <span className="brand__name">Такт</span>
        </div>
        <nav className="topbar__nav" aria-label="Разделы">
          <button
            type="button"
            className="topbar__link"
            onClick={() => setPanel('stats')}
            aria-haspopup="dialog"
          >
            <BarChart3 size={17} strokeWidth={1.8} aria-hidden="true" />
            <span>Статистика</span>
          </button>
          <button
            type="button"
            className="topbar__link"
            onClick={() => setPanel('settings')}
            aria-haspopup="dialog"
          >
            <Settings2 size={17} strokeWidth={1.8} aria-hidden="true" />
            <span>Настройки</span>
          </button>
        </nav>
      </header>

      {!storageOk ? (
        <div className="storage-warning" role="alert">
          <TriangleAlert size={18} strokeWidth={1.8} aria-hidden="true" />
          <span>
            Браузер не разрешил сохранить данные. Таймер работает, но после перезагрузки настройки,
            задачи и история могут не сохраниться.
          </span>
        </div>
      ) : null}

      <main className="workspace">
        <section
          className="timer-column"
          id="timer-stage"
          role="tabpanel"
          aria-labelledby={`mode-${timer.phase}`}
        >
          <ModeSwitch phase={timer.phase} status={timer.status} onChange={changePhase} />

          <div className="dial-wrap">
            <TimerDial
              phase={timer.phase}
              status={timer.status}
              remainingMs={takt.remainingMs}
              progress={takt.progress}
            />
          </div>

          <div className="controls">
            <button
              type="button"
              className="button button--primary"
              onClick={togglePrimary}
              aria-keyshortcuts="Space"
              aria-label={`${primaryLabel} — текущая фаза: ${PHASE_LABELS[timer.phase]}`}
            >
              <PrimaryIcon size={19} strokeWidth={2} fill={timer.status === 'running' ? 'currentColor' : 'none'} aria-hidden="true" />
              <span>{primaryLabel}</span>
            </button>
            <button type="button" className="button button--quiet" onClick={takt.reset}>
              <RotateCcw size={16} strokeWidth={1.9} aria-hidden="true" />
              <span>Сбросить</span>
            </button>
            <button type="button" className="button button--quiet" onClick={takt.skip}>
              <SkipForward size={16} strokeWidth={1.9} aria-hidden="true" />
              <span>Пропустить</span>
            </button>
          </div>

          {notice ? (
            <aside
              className={`completion-note completion-note--${notice.kind}`}
              aria-label="Сообщение таймера"
            >
              <span className="completion-note__icon" aria-hidden="true">
                {notice.kind === 'focus' ? (
                  <CheckCircle2 size={19} strokeWidth={1.8} />
                ) : (
                  <Coffee size={19} strokeWidth={1.8} />
                )}
              </span>
              <p className="completion-note__text">{notice.text}</p>
              <button
                type="button"
                className="icon-button icon-button--small completion-note__close"
                onClick={dismissNotice}
                aria-label="Скрыть сообщение о завершении фазы"
              >
                <X size={16} strokeWidth={1.9} aria-hidden="true" />
              </button>
            </aside>
          ) : null}

          <div className="session">
            <div className="session__task">
              <span className="eyebrow">Текущая задача</span>
              <p className="session__task-title" title={currentTaskTitle ?? undefined}>
                {currentTaskTitle ?? 'Без задачи'}
              </p>
              {nextBindingChanged ? <p className="session__next">{nextBindingText}</p> : null}
            </div>
            <div className="round-info">
              <span className="eyebrow">Прогресс круга</span>
              <div className="round-info__line">
                <span className="round-info__caption">{cycleCaption(timer, settings)}</span>
                <span className="round-dots" aria-hidden="true">
                  {dots.map((index) => (
                    <span
                      key={index}
                      className={`round-dot${index < cycleDone ? ' round-dot--done' : ''}${index === currentDot ? ' round-dot--current' : ''}`}
                    />
                  ))}
                </span>
              </div>
            </div>
          </div>
        </section>

        <aside className="tasks-column" aria-label="Задачи">
          <TasksPanel
            tasks={tasks}
            activeTaskId={activeTaskId}
            onAdd={takt.addTask}
            onSelect={takt.toggleTaskSelection}
            onToggleDone={takt.toggleTaskDone}
            onRename={takt.renameTask}
            onDelete={takt.deleteTask}
            onRestore={takt.restoreDeletedTask}
          />
        </aside>
      </main>

      <footer className="app-footer">
        <span>
          <kbd>Пробел</kbd> — начать, поставить на паузу или продолжить
        </span>
        <span className="app-footer__dot" aria-hidden="true">·</span>
        <span>Данные остаются в этом браузере</span>
      </footer>

      {panel === 'settings' ? (
        <SettingsPanel settings={settings} onChange={takt.updateSettings} onClose={() => setPanel(null)} />
      ) : null}
      {panel === 'stats' ? (
        <StatsPanel history={takt.history} now={takt.now} onClose={() => setPanel(null)} />
      ) : null}
    </div>
  )
}
