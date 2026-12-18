import { PHASE_LABELS } from '../domain/settings'
import type { Completion } from '../domain/types'

export type NotificationPermissionState = NotificationPermission | 'unsupported'

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window
}

export function getNotificationPermission(): NotificationPermissionState {
  if (!isNotificationSupported()) return 'unsupported'
  try {
    return Notification.permission
  } catch {
    return 'unsupported'
  }
}

/**
 * Запрашивает разрешение. Вызывать только из обработчика действия пользователя
 * (переключатель или кнопка), а не при загрузке страницы.
 */
export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  if (!isNotificationSupported()) return 'unsupported'
  try {
    const result = await Notification.requestPermission()
    return result === 'granted' || result === 'denied' || result === 'default'
      ? result
      : getNotificationPermission()
  } catch {
    return getNotificationPermission()
  }
}

let activeNotification: Notification | null = null

export function buildNotificationText(completion: Completion): { title: string; body: string } {
  const nextName = PHASE_LABELS[completion.nextPhase].toLowerCase()
  if (completion.phase === 'focus') {
    const task = completion.taskTitle ? `Задача «${completion.taskTitle}». ` : ''
    const next = completion.autoStarted
      ? `Уже идёт: ${nextName}.`
      : `Дальше — ${nextName}. Нажмите «Начать», когда будете готовы.`
    return { title: 'Фокус завершён', body: `${task}${completion.durationMinutes} мин фокуса позади. ${next}` }
  }
  return {
    title: 'Отдых завершён',
    body: completion.autoStarted
      ? 'Автоматически начат новый фокус.'
      : 'Можно возвращаться к работе. Нажмите «Начать», когда будете готовы.',
  }
}

/**
 * Показывает системное уведомление, только если разрешение уже получено.
 * При отказе, отсутствии поддержки или ошибке молча возвращает false — таймер не зависит от уведомлений.
 */
export function showPhaseNotification(completion: Completion): boolean {
  if (getNotificationPermission() !== 'granted') return false
  try {
    const { title, body } = buildNotificationText(completion)
    activeNotification?.close()
    const icon = `${import.meta.env.BASE_URL}favicon.svg`
    const notification = new Notification(title, { body, icon, tag: 'takt-phase' })
    activeNotification = notification
    notification.onclick = () => {
      window.focus()
      notification.close()
    }
    return true
  } catch {
    return false
  }
}
