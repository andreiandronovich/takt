export type Phase = 'focus' | 'short' | 'long'

export type TimerStatus = 'idle' | 'running' | 'paused'

export type ThemePreference = 'light' | 'dark' | 'system'

export type SoundScene = 'focus-end' | 'break-end' | 'test'

export interface Settings {
  focusMinutes: number
  shortMinutes: number
  longMinutes: number
  cycleSize: number
  autoStartFocus: boolean
  autoStartBreak: boolean
  soundEnabled: boolean
  /** Громкость в процентах: 0–100. */
  volume: number
  notificationsEnabled: boolean
  theme: ThemePreference
}

export interface Task {
  id: string
  title: string
  done: boolean
  completedFocuses: number
  createdAt: number
}

/** Снимок задачи, выбранной в момент старта фокуса. */
export interface TaskRef {
  id: string
  title: string
}

/** В историю попадают только доведённые до конца фокус-сессии. */
export interface HistoryEntry {
  id: string
  startedAt: number
  completedAt: number
  phase: 'focus'
  taskId: string | null
  taskTitle: string | null
  durationMinutes: number
}

export interface TimerState {
  phase: Phase
  status: TimerStatus
  /** Полная длительность текущей фазы, зафиксированная на момент старта. */
  durationMs: number
  /** Остаток для паузы или подготовленной фазы. Для running считается от endsAt. */
  remainingMs: number
  /** Абсолютный момент окончания, пока таймер идёт. */
  endsAt: number | null
  /** Сколько фокусов текущего круга уже засчитано. */
  cycleDone: number
  sessionTask: TaskRef | null
  startedAt: number | null
  sessionId: string | null
}

export interface TaktData {
  version: 1
  settings: Settings
  tasks: Task[]
  activeTaskId: string | null
  history: HistoryEntry[]
  timer: TimerState
}

export interface Completion {
  phase: Phase
  completedAt: number
  durationMinutes: number
  taskTitle: string | null
  nextPhase: Phase
  autoStarted: boolean
}

export interface ReconcileResult {
  data: TaktData
  completion: Completion | null
}
