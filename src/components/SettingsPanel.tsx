import { useId, useState } from 'react'
import { Bell, Info, Monitor, Moon, Sun, Volume2 } from 'lucide-react'
import { LIMITS } from '../domain/settings'
import type { Settings, ThemePreference } from '../domain/types'
import { playChime } from '../lib/audio'
import {
  getNotificationPermission,
  requestNotificationPermission,
  type NotificationPermissionState,
} from '../lib/notifications'
import { Drawer } from './Drawer'
import { Stepper } from './Stepper'
import { Switch } from './Switch'

interface SettingsPanelProps {
  settings: Settings
  onChange: (next: Settings) => void
  onClose: () => void
}

const THEMES: { value: ThemePreference; label: string; Icon: typeof Sun }[] = [
  { value: 'light', label: 'Светлая', Icon: Sun },
  { value: 'dark', label: 'Тёмная', Icon: Moon },
  { value: 'system', label: 'Системная', Icon: Monitor },
]

export function SettingsPanel({ settings, onChange, onClose }: SettingsPanelProps) {
  const ids = useId()
  const [permission, setPermission] = useState<NotificationPermissionState>(getNotificationPermission)
  const [notificationBusy, setNotificationBusy] = useState(false)
  const [notificationMessage, setNotificationMessage] = useState<string | null>(null)
  const [audioMessage, setAudioMessage] = useState<string | null>(null)

  const patch = (changes: Partial<Settings>) => onChange({ ...settings, ...changes })

  const toggleNotifications = async () => {
    if (notificationBusy) return
    if (settings.notificationsEnabled) {
      patch({ notificationsEnabled: false })
      setNotificationMessage('Уведомления выключены.')
      return
    }

    const current = getNotificationPermission()
    setPermission(current)
    if (current === 'unsupported') {
      setNotificationMessage('Этот браузер не поддерживает уведомления. Таймер будет работать как обычно.')
      return
    }
    if (current === 'denied') {
      setNotificationMessage('Уведомления запрещены в настройках браузера. Таймер продолжит работать без них.')
      return
    }
    if (current === 'granted') {
      patch({ notificationsEnabled: true })
      setNotificationMessage('Уведомления включены. Они приходят, только пока вкладка открыта.')
      return
    }

    // Разрешение запрашивается строго по нажатию пользователя, не при загрузке страницы.
    setNotificationBusy(true)
    const result = await requestNotificationPermission()
    setNotificationBusy(false)
    setPermission(result)
    if (result === 'granted') {
      patch({ notificationsEnabled: true })
      setNotificationMessage('Уведомления включены. Они приходят, только пока вкладка открыта.')
    } else if (result === 'denied') {
      setNotificationMessage('Разрешение не выдано. Таймер продолжит работать без уведомлений.')
    } else {
      setNotificationMessage('Запрос закрыт без ответа. Уведомления не включены, таймер работает как обычно.')
    }
  }

  const testSound = async () => {
    if (settings.volume === 0) {
      setAudioMessage('Громкость 0% — сигнал сейчас не слышен. Увеличьте громкость, чтобы проверить звук.')
      return
    }
    const ok = await playChime('test', settings.volume)
    setAudioMessage(
      ok ? 'Прозвучал короткий сигнал.' : 'Не удалось воспроизвести звук в этом браузере.',
    )
  }

  const notificationsNoteId = `${ids}-notifications-note`
  const permissionWarning =
    settings.notificationsEnabled && permission === 'denied'
      ? 'Уведомления запрещены в настройках браузера. Таймер продолжает работать, но системных уведомлений не будет.'
      : null

  return (
    <Drawer title="Настройки" eyebrow="Такт" onClose={onClose}>
      <section className="settings-group" aria-labelledby={`${ids}-theme`}>
        <h3 id={`${ids}-theme`} className="settings-group__title">
          Оформление
        </h3>
        <div className="choice-row" role="group" aria-labelledby={`${ids}-theme`}>
          {THEMES.map(({ value, label, Icon }) => (
            <button
              key={value}
              type="button"
              className="choice"
              aria-pressed={settings.theme === value}
              onClick={() => patch({ theme: value })}
            >
              <Icon size={16} strokeWidth={1.8} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="settings-group" aria-labelledby={`${ids}-duration`}>
        <h3 id={`${ids}-duration`} className="settings-group__title">
          Длительность
        </h3>
        <div className="settings-rows">
          <div className="settings-row">
            <span className="settings-row__label">Фокус</span>
            <Stepper
              label="Длительность фокуса, минут"
              value={settings.focusMinutes}
              min={LIMITS.minutesMin}
              max={LIMITS.minutesMax}
              unit="мин"
              onChange={(value) => patch({ focusMinutes: value })}
            />
          </div>
          <div className="settings-row">
            <span className="settings-row__label">Короткий отдых</span>
            <Stepper
              label="Длительность короткого отдыха, минут"
              value={settings.shortMinutes}
              min={LIMITS.minutesMin}
              max={LIMITS.minutesMax}
              unit="мин"
              onChange={(value) => patch({ shortMinutes: value })}
            />
          </div>
          <div className="settings-row">
            <span className="settings-row__label">Длинный отдых</span>
            <Stepper
              label="Длительность длинного отдыха, минут"
              value={settings.longMinutes}
              min={LIMITS.minutesMin}
              max={LIMITS.minutesMax}
              unit="мин"
              onChange={(value) => patch({ longMinutes: value })}
            />
          </div>
          <div className="settings-row">
            <span className="settings-row__label">Фокусов в круге</span>
            <Stepper
              label="Количество фокус-сессий в круге"
              value={settings.cycleSize}
              min={LIMITS.cycleMin}
              max={LIMITS.cycleMax}
              onChange={(value) => patch({ cycleSize: value })}
            />
          </div>
        </div>
        <p className="settings-hint">
          <Info size={16} strokeWidth={1.8} aria-hidden="true" />
          <span>
            Новая длительность применяется со следующей фазы. Текущая фаза — идущая или на паузе —
            не обнулится и завершится со своей прежней длительностью. Допустимо от 1 до 120 минут и
            от 1 до 12 фокусов в круге.
          </span>
        </p>
      </section>

      <section className="settings-group" aria-labelledby={`${ids}-auto`}>
        <h3 id={`${ids}-auto`} className="settings-group__title">
          Автозапуск
        </h3>
        <div className="settings-rows">
          <div className="settings-row settings-row--switch">
            <div className="settings-row__text">
              <span className="settings-row__label">Автоматически начинать фокус</span>
              <span className="settings-row__desc">Новый фокус стартует сразу после отдыха.</span>
            </div>
            <Switch
              checked={settings.autoStartFocus}
              onChange={() => patch({ autoStartFocus: !settings.autoStartFocus })}
              label="Автоматически начинать фокус"
            />
          </div>
          <div className="settings-row settings-row--switch">
            <div className="settings-row__text">
              <span className="settings-row__label">Автоматически начинать отдых</span>
              <span className="settings-row__desc">Отдых стартует сразу после завершённого фокуса.</span>
            </div>
            <Switch
              checked={settings.autoStartBreak}
              onChange={() => patch({ autoStartBreak: !settings.autoStartBreak })}
              label="Автоматически начинать отдых"
            />
          </div>
        </div>
        <p className="settings-note">
          Если автозапуск выключен, следующая фаза просто готовится и ждёт кнопку «Начать».
        </p>
      </section>

      <section className="settings-group" aria-labelledby={`${ids}-sound`}>
        <h3 id={`${ids}-sound`} className="settings-group__title">
          Звук
        </h3>
        <div className="settings-rows">
          <div className="settings-row settings-row--switch">
            <div className="settings-row__text">
              <span className="settings-row__label">Сигнал по окончании фазы</span>
              <span className="settings-row__desc">Короткий негромкий сигнал без резких звуков.</span>
            </div>
            <Switch
              checked={settings.soundEnabled}
              onChange={() => patch({ soundEnabled: !settings.soundEnabled })}
              label="Сигнал по окончании фазы"
            />
          </div>
          <div className="settings-volume">
            <div className="settings-volume__head">
              <label htmlFor={`${ids}-volume`} className="settings-row__label">
                Громкость
              </label>
              <output htmlFor={`${ids}-volume`} className="settings-volume__value">
                {settings.volume}%
              </output>
            </div>
            <input
              id={`${ids}-volume`}
              className="range"
              type="range"
              min={LIMITS.volumeMin}
              max={LIMITS.volumeMax}
              step={1}
              value={settings.volume}
              onChange={(event) => patch({ volume: Number(event.target.value) })}
            />
          </div>
        </div>
        <div className="settings-actions">
          <button
            type="button"
            className="button button--outline button--small"
            onClick={() => void testSound()}
          >
            <Volume2 size={16} strokeWidth={1.8} aria-hidden="true" />
            Проверить звук
          </button>
          <span className="settings-feedback" role="status" aria-live="polite">
            {audioMessage}
          </span>
        </div>
      </section>

      <section className="settings-group" aria-labelledby={`${ids}-notifications`}>
        <h3 id={`${ids}-notifications`} className="settings-group__title">
          Уведомления
        </h3>
        <div className="settings-rows">
          <div className="settings-row settings-row--switch">
            <div className="settings-row__text">
              <span className="settings-row__label">Уведомления браузера</span>
              <span id={notificationsNoteId} className="settings-row__desc">
                Работают, только пока вкладка открыта. В закрытой вкладке уведомления не придут.
              </span>
            </div>
            <Switch
              checked={settings.notificationsEnabled}
              onChange={() => void toggleNotifications()}
              label="Уведомления браузера"
              describedBy={notificationsNoteId}
              disabled={notificationBusy}
            />
          </div>
        </div>
        <p className="settings-hint">
          <Bell size={16} strokeWidth={1.8} aria-hidden="true" />
          <span>
            Разрешение браузер запросит только при включении. Если вы откажете, таймер продолжит
            работать как обычно.
          </span>
        </p>
        {permissionWarning ? (
          <p className="settings-message settings-message--warning" role="status">
            {permissionWarning}
          </p>
        ) : null}
        {notificationMessage ? (
          <p className="settings-message" role="status" aria-live="polite">
            {notificationMessage}
          </p>
        ) : null}
      </section>

      <p className="settings-footnote">Изменения сохраняются автоматически в этом браузере.</p>
    </Drawer>
  )
}
