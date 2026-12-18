import { PHASE_LABELS } from '../domain/settings'
import type { Completion } from '../domain/types'

/** Текст видимого уведомления и объявления для скринридера о завершении фазы. */
export function completionNotice(completion: Completion, restored: boolean): string {
  const nextName = PHASE_LABELS[completion.nextPhase].toLowerCase()

  if (completion.phase === 'focus') {
    const opening = restored
      ? 'Пока вкладка была закрыта, фокус завершился.'
      : 'Фокус завершён.'
    const credit = completion.taskTitle
      ? `Задача «${completion.taskTitle}»: ${completion.durationMinutes} мин в зачёт.`
      : `${completion.durationMinutes} мин фокуса в зачёт.`
    const next = completion.autoStarted
      ? `Уже идёт: ${nextName}.`
      : `Следующая фаза — ${nextName}, она готова к старту.`
    return `${opening} ${credit} ${next}`
  }

  const opening = restored
    ? 'Пока вкладка была закрыта, отдых завершился.'
    : 'Отдых завершён.'
  return completion.autoStarted
    ? `${opening} Автоматически начат новый фокус.`
    : `${opening} Фокус готов к старту.`
}
