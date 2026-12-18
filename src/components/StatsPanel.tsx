import { Download, History } from 'lucide-react'
import { buildHistoryCsv } from '../domain/csv'
import { getTodayStats, getWeekStats, sortHistoryNewestFirst } from '../domain/statistics'
import type { HistoryEntry } from '../domain/types'
import {
  historyDate,
  historyTime,
  localDateStamp,
  sessionsLabel,
  weekdayShort,
} from '../lib/format'
import { Drawer } from './Drawer'

interface StatsPanelProps {
  history: readonly HistoryEntry[]
  now: number
  onClose: () => void
}

function fullDayLabel(timestamp: number): string {
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' }).format(timestamp)
}

function downloadCsv(history: readonly HistoryEntry[], now: number) {
  const csv = buildHistoryCsv(history)
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `takt-history-${localDateStamp(now)}.csv`
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function StatsPanel({ history, now, onClose }: StatsPanelProps) {
  const today = getTodayStats(history, now)
  const week = getWeekStats(history, now)
  const maxMinutes = Math.max(...week.map((day) => day.minutes), 0)
  const weekTotal = week.reduce((sum, day) => sum + day.sessions, 0)
  const entries = sortHistoryNewestFirst(history)
  const hasHistory = entries.length > 0

  return (
    <Drawer
      title="Статистика"
      eyebrow="Итоги"
      onClose={onClose}
      footer={
        <button
          type="button"
          className="button button--outline button--wide"
          onClick={() => downloadCsv(history, now)}
          disabled={!hasHistory}
          title={hasHistory ? undefined : 'История пока пуста'}
        >
          <Download size={17} strokeWidth={1.8} aria-hidden="true" />
          Экспортировать историю в CSV
        </button>
      }
    >
      <section className="stats-today" aria-label="Сегодня">
        <h3 className="stats-section-title">Сегодня</h3>
        <dl className="stats-numbers">
          <div className="stats-number">
            <dt className="stats-number__label">Минуты фокуса</dt>
            <dd className="stats-number__value">
              {today.minutes}
              <span className="stats-number__unit">мин</span>
            </dd>
          </div>
          <div className="stats-number">
            <dt className="stats-number__label">Завершённые сессии</dt>
            <dd className="stats-number__value">{today.sessions}</dd>
          </div>
        </dl>
        <p className="stats-today__caption">
          {today.sessions === 0
            ? 'Сегодня завершённых фокусов пока нет.'
            : `${today.minutes} мин фокуса · ${sessionsLabel(today.sessions)}`}
        </p>
      </section>

      <section className="stats-group" aria-labelledby="week-chart-title">
        <h3 id="week-chart-title" className="stats-section-title">
          Последние 7 дней
        </h3>
        <ul className="week-chart" aria-label="Минуты фокуса по дням за последние 7 дней">
          {week.map((day) => {
            const height = maxMinutes > 0 && day.minutes > 0 ? Math.max(4, (day.minutes / maxMinutes) * 100) : 0
            const label = `${weekdayShort(day.dayStart)}, ${fullDayLabel(day.dayStart)}${day.isToday ? ' (сегодня)' : ''}: ${day.minutes} мин, ${sessionsLabel(day.sessions)}`
            return (
              <li key={day.dayStart} className={`week-chart__day${day.isToday ? ' week-chart__day--today' : ''}`} aria-label={label}>
                <span className="week-chart__value" aria-hidden="true">
                  {day.minutes > 0 ? day.minutes : ''}
                </span>
                <div className="week-chart__well" aria-hidden="true">
                  <div
                    className="week-chart__bar"
                    style={{ height: `${height}%` }}
                    data-empty={height === 0 ? 'true' : undefined}
                  />
                </div>
                <span className="week-chart__label" aria-hidden="true">
                  {day.isToday ? 'сегодня' : weekdayShort(day.dayStart)}
                </span>
              </li>
            )
          })}
        </ul>
        {weekTotal === 0 ? (
          <p className="stats-empty-note">За последние 7 дней завершённых фокусов нет.</p>
        ) : null}
      </section>

      <section className="stats-group" aria-labelledby="history-title">
        <div className="stats-group__head">
          <h3 id="history-title" className="stats-section-title">
            История
          </h3>
          {hasHistory ? <span className="stats-count">{sessionsLabel(entries.length)}</span> : null}
        </div>
        {hasHistory ? (
          <ul className="history-list">
            {entries.map((entry) => (
              <li key={entry.id} className="history-entry">
                <time
                  className="history-entry__when"
                  dateTime={new Date(entry.completedAt).toISOString()}
                  aria-label={`${historyDate(entry.completedAt)}, ${historyTime(entry.completedAt)}`}
                >
                  <span className="history-entry__date">{historyDate(entry.completedAt)}</span>
                  <span className="history-entry__time">{historyTime(entry.completedAt)}</span>
                </time>
                <span
                  className={`history-entry__task${entry.taskTitle ? '' : ' history-entry__task--none'}`}
                  title={entry.taskTitle ?? 'Без задачи'}
                >
                  {entry.taskTitle ?? 'Без задачи'}
                </span>
                <span className="history-entry__duration">{entry.durationMinutes} мин</span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="history-empty">
            <History size={24} strokeWidth={1.5} aria-hidden="true" />
            <p>Здесь появятся завершённые фокусы с названием задачи и длительностью.</p>
            <p className="history-empty__note">
              Сброшенные и пропущенные фазы в статистику не попадают.
            </p>
          </div>
        )}
      </section>
    </Drawer>
  )
}
