import { PHASE_LABELS } from '../domain/settings'
import type { Phase, TimerStatus } from '../domain/types'
import { formatClock } from '../lib/format'

interface TimerDialProps {
  phase: Phase
  status: TimerStatus
  remainingMs: number
  progress: number
}

const CENTER = 220
const TICKS = Array.from({ length: 60 }, (_, index) => index)

function polar(radius: number, degrees: number): [number, number] {
  const radians = ((degrees - 90) * Math.PI) / 180
  return [CENTER + radius * Math.cos(radians), CENTER + radius * Math.sin(radians)]
}

function spokenTime(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes} мин ${seconds} с`
}

const STATUS_CAPTION: Record<TimerStatus, string> = {
  idle: 'Готов к старту',
  running: 'Идёт отсчёт',
  paused: 'Пауза',
}

/**
 * Единственный выразительный объект экрана: измерительная шкала из 60 рисок.
 * Пройденные риски и дуга окрашены акцентом текущей фазы, остальные приглушены.
 */
export function TimerDial({ phase, status, remainingMs, progress }: TimerDialProps) {
  const clamped = Math.min(1, Math.max(0, progress))
  const radius = 214
  const circumference = 2 * Math.PI * radius
  const time = formatClock(remainingMs)
  const statusCaption = status === 'running' && phase !== 'focus' ? 'Идёт отдых' : STATUS_CAPTION[status]
  const ariaLabel = `${PHASE_LABELS[phase]}. ${statusCaption}. Осталось ${spokenTime(remainingMs)}.`

  return (
    <div className="dial" data-phase={phase}>
      <svg className="dial__svg" viewBox="0 0 440 440" aria-hidden="true" focusable="false">
        <circle className="dial__track" cx={CENTER} cy={CENTER} r={radius} />
        <circle
          className="dial__arc"
          cx={CENTER}
          cy={CENTER}
          r={radius}
          transform={`rotate(-90 ${CENTER} ${CENTER})`}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - clamped)}
          style={{ opacity: clamped > 0.0005 ? 1 : 0 }}
        />
        <g className="dial__ticks">
          {TICKS.map((index) => {
            const major = index % 5 === 0
            const angle = index * 6
            const inner = major ? 190 : 198
            const [x1, y1] = polar(inner, angle)
            const [x2, y2] = polar(206, angle)
            const done = index / 60 < clamped
            return (
              <line
                key={index}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                className={`dial__tick${major ? ' dial__tick--major' : ''}${done ? ' dial__tick--done' : ''}`}
              />
            )
          })}
        </g>
      </svg>
      <div className="dial__center">
        <span className="dial__phase">{PHASE_LABELS[phase]}</span>
        <div className="dial__time" role="timer" aria-label={ariaLabel}>
          <span className="dial__time-text" aria-hidden="true">
            {time}
          </span>
        </div>
        <span className="dial__status" aria-hidden="true">
          <span className="dial__status-mark" />
          {statusCaption}
        </span>
      </div>
    </div>
  )
}
