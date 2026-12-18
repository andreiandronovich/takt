import { useEffect, useId, useState } from 'react'
import { Minus, Plus } from 'lucide-react'

interface StepperProps {
  label: string
  value: number
  min: number
  max: number
  unit?: string
  onChange: (value: number) => void
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** Числовое поле с шагами: можно ввести значение вручную или менять кнопками «−» и «+». */
export function Stepper({ label, value, min, max, unit, onChange }: StepperProps) {
  const id = useId()
  const [text, setText] = useState(String(value))

  useEffect(() => {
    setText(String(value))
  }, [value])

  const apply = (raw: string) => {
    if (!/^\d{1,3}$/.test(raw.trim())) {
      setText(String(value))
      return
    }
    const parsed = Number(raw)
    const next = clamp(parsed, min, max)
    setText(String(next))
    if (next !== value) onChange(next)
  }

  const stepBy = (delta: number) => {
    const next = clamp(value + delta, min, max)
    setText(String(next))
    if (next !== value) onChange(next)
  }

  return (
    <div className="stepper">
      <button
        type="button"
        className="stepper__button"
        onClick={() => stepBy(-1)}
        disabled={value <= min}
        aria-label={`Уменьшить: ${label}`}
      >
        <Minus size={16} strokeWidth={1.9} aria-hidden="true" />
      </button>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <input
        id={id}
        className="stepper__input"
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={text}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        onChange={(event) => {
          const raw = event.target.value.replace(/[^\d]/g, '').slice(0, 3)
          setText(raw)
          if (/^\d+$/.test(raw)) {
            const parsed = Number(raw)
            if (parsed >= min && parsed <= max && parsed !== value) onChange(parsed)
          }
        }}
        onBlur={(event) => apply(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            apply(event.currentTarget.value)
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault()
            stepBy(1)
          }
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            stepBy(-1)
          }
        }}
      />
      {unit ? <span className="stepper__unit" aria-hidden="true">{unit}</span> : null}
      <button
        type="button"
        className="stepper__button"
        onClick={() => stepBy(1)}
        disabled={value >= max}
        aria-label={`Увеличить: ${label}`}
      >
        <Plus size={16} strokeWidth={1.9} aria-hidden="true" />
      </button>
    </div>
  )
}
