import type { SoundScene } from '../domain/types'

interface ChimeNote {
  frequency: number
  /** Задержка от начала сигнала, в секундах. */
  offset: number
  duration: number
  /** Относительная громкость ноты, 0–1. */
  level: number
}

/**
 * Короткие мягкие сигналы: восходящий — фокус завершён, спокойный нисходящий — отдых.
 * Синтез через Web Audio API, без внешних аудиофайлов и сети.
 */
export const CHIMES: Record<SoundScene, readonly ChimeNote[]> = {
  'focus-end': [
    { frequency: 587.33, offset: 0, duration: 0.36, level: 0.8 }, // ре5
    { frequency: 783.99, offset: 0.16, duration: 0.4, level: 0.68 }, // соль5
    { frequency: 1174.66, offset: 0.34, duration: 0.62, level: 0.46 }, // ре6
  ],
  'break-end': [
    { frequency: 783.99, offset: 0, duration: 0.36, level: 0.7 },
    { frequency: 587.33, offset: 0.17, duration: 0.5, level: 0.6 },
  ],
  test: [
    { frequency: 587.33, offset: 0, duration: 0.32, level: 0.72 },
    { frequency: 783.99, offset: 0.15, duration: 0.48, level: 0.58 },
  ],
}

type AudioWindow = Window & { webkitAudioContext?: typeof AudioContext }

let context: AudioContext | null = null

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  if (context && context.state !== 'closed') return context
  const Ctor = window.AudioContext ?? (window as AudioWindow).webkitAudioContext
  if (!Ctor) return null
  try {
    context = new Ctor()
    return context
  } catch {
    return null
  }
}

/**
 * Создаёт и «будит» аудиоконтекст во время жеста пользователя (клик или клавиша),
 * чтобы сигнал в конце фазы мог проиграться без дополнительного разрешения.
 */
export function unlockAudio(): void {
  const ctx = getContext()
  if (!ctx) return
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => undefined)
  }
}

function clampVolume(volumePercent: number): number {
  if (!Number.isFinite(volumePercent)) return 0
  return Math.min(100, Math.max(0, volumePercent))
}

/**
 * Проигрывает короткий сигнал с указанной громкостью в процентах.
 * Возвращает false, если Web Audio недоступен или контекст не удалось запустить.
 */
export async function playChime(scene: SoundScene, volumePercent: number): Promise<boolean> {
  const volume = clampVolume(volumePercent)
  // Нулевая громкость — это осознанная тишина, а не ошибка воспроизведения.
  if (volume === 0) return true
  const ctx = getContext()
  if (!ctx) return false

  try {
    if (ctx.state === 'suspended') await ctx.resume()
    if (ctx.state !== 'running') return false

    const master = ctx.createGain()
    // Ненавязчивая громкость: даже на 100% сигнал остаётся коротким и мягким.
    master.gain.value = Math.pow(volume / 100, 1.4) * 0.24
    master.connect(ctx.destination)

    const origin = ctx.currentTime + 0.02
    const notes = CHIMES[scene]

    for (const note of notes) {
      const start = origin + note.offset
      const end = start + note.duration
      const envelope = ctx.createGain()
      const peak = note.level
      envelope.gain.setValueAtTime(0.0001, start)
      envelope.gain.exponentialRampToValueAtTime(peak, start + 0.028)
      envelope.gain.exponentialRampToValueAtTime(0.0001, end)
      envelope.connect(master)

      // Основной тон — синусоида, тихая октава придаёт оттенок маленького колокольчика.
      const fundamental = ctx.createOscillator()
      fundamental.type = 'sine'
      fundamental.frequency.setValueAtTime(note.frequency, start)
      const overtone = ctx.createOscillator()
      overtone.type = 'sine'
      overtone.frequency.setValueAtTime(note.frequency * 2, start)
      const overtoneGain = ctx.createGain()
      overtoneGain.gain.setValueAtTime(0.1, start)
      overtone.connect(overtoneGain)
      overtoneGain.connect(envelope)
      fundamental.connect(envelope)

      fundamental.start(start)
      overtone.start(start)
      fundamental.stop(end + 0.06)
      overtone.stop(end + 0.06)
    }
    return true
  } catch {
    return false
  }
}
