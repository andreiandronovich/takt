import { PHASES, PHASE_LABELS } from '../domain/settings'
import type { Phase, TimerStatus } from '../domain/types'

interface ModeSwitchProps {
  phase: Phase
  status: TimerStatus
  onChange: (phase: Phase) => void
}

const SHORT_LABELS: Record<Phase, string> = {
  focus: 'Фокус',
  short: 'Короткий отдых',
  long: 'Длинный отдых',
}

export function ModeSwitch({ phase, status, onChange }: ModeSwitchProps) {
  const locked = status !== 'idle'
  return (
    <div className="mode-switch" role="tablist" aria-label="Режим таймера">
      {PHASES.map((item) => {
        const selected = item === phase
        return (
          <button
            key={item}
            type="button"
            role="tab"
            id={`mode-${item}`}
            aria-selected={selected}
            aria-controls="timer-stage"
            aria-label={PHASE_LABELS[item]}
            disabled={locked && !selected}
            title={locked && !selected ? 'Сначала завершите или сбросьте текущую фазу' : undefined}
            className="mode-switch__option"
            onClick={() => onChange(item)}
            tabIndex={selected ? 0 : -1}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
              event.preventDefault()
              const direction = event.key === 'ArrowRight' ? 1 : -1
              const index = PHASES.indexOf(item)
              for (let step = 1; step <= PHASES.length; step += 1) {
                const candidate = PHASES[(index + direction * step + PHASES.length * step) % PHASES.length]
                if (locked && candidate !== phase) continue
                if (candidate === phase && locked) continue
                onChange(candidate)
                window.requestAnimationFrame(() => document.getElementById(`mode-${candidate}`)?.focus())
                break
              }
            }}
          >
            {SHORT_LABELS[item]}
          </button>
        )
      })}
    </div>
  )
}
