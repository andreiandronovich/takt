interface SwitchProps {
  checked: boolean
  onChange: () => void
  label: string
  describedBy?: string
  disabled?: boolean
}

/** Переключатель на нативной кнопке: работает с клавиатуры, состояние озвучивается как switch. */
export function Switch({ checked, onChange, label, describedBy, disabled }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      disabled={disabled}
      className="switch"
      onClick={onChange}
    >
      <span className="switch__thumb" aria-hidden="true" />
    </button>
  )
}
