import { useId, useRef, useState, type FormEvent } from 'react'
import { Check, CheckCircle2, Circle, ListTodo, Pencil, Plus, Trash2, Undo2, X } from 'lucide-react'
import { TASK_TITLE_MAX } from '../domain/store'
import type { Task } from '../domain/types'
import { focusCountLabel } from '../lib/format'

interface TasksPanelProps {
  tasks: readonly Task[]
  activeTaskId: string | null
  onAdd: (title: string) => void
  onSelect: (id: string) => void
  onToggleDone: (id: string) => void
  onRename: (id: string, title: string) => void
  onDelete: (id: string) => void
  onRestore: (task: Task, index: number, wasActive: boolean) => void
}

interface DeletedSnapshot {
  task: Task
  index: number
  wasActive: boolean
}

export function TasksPanel({
  tasks,
  activeTaskId,
  onAdd,
  onSelect,
  onToggleDone,
  onRename,
  onDelete,
  onRestore,
}: TasksPanelProps) {
  const ids = useId()
  const [draft, setDraft] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [editError, setEditError] = useState<string | null>(null)
  const [deleted, setDeleted] = useState<DeletedSnapshot | null>(null)
  const addInputRef = useRef<HTMLInputElement>(null)
  const doneCount = tasks.filter((task) => task.done).length

  const submitNew = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const title = draft.trim()
    if (!title) return
    onAdd(title)
    setDraft('')
    addInputRef.current?.focus()
  }

  const startEditing = (task: Task) => {
    setEditingId(task.id)
    setEditDraft(task.title)
    setEditError(null)
  }

  const cancelEditing = () => {
    setEditingId(null)
    setEditDraft('')
    setEditError(null)
  }

  const submitRename = (event: FormEvent<HTMLFormElement>, task: Task) => {
    event.preventDefault()
    const title = editDraft.trim()
    if (!title) {
      setEditError('Название не может быть пустым.')
      return
    }
    onRename(task.id, title)
    cancelEditing()
  }

  const handleDelete = (task: Task) => {
    const index = tasks.findIndex((item) => item.id === task.id)
    if (index < 0) return
    if (editingId === task.id) cancelEditing()
    setDeleted({ task: { ...task }, index, wasActive: activeTaskId === task.id })
    onDelete(task.id)
  }

  const undoDelete = () => {
    if (!deleted) return
    onRestore(deleted.task, deleted.index, deleted.wasActive)
    setDeleted(null)
  }

  return (
    <section className="tasks-panel" aria-labelledby={`${ids}-title`}>
      <header className="tasks-panel__head">
        <h2 id={`${ids}-title`} className="tasks-panel__title">
          Задачи
        </h2>
        {tasks.length > 0 ? (
          <span className="tasks-panel__summary">
            {doneCount} из {tasks.length} выполнено
          </span>
        ) : null}
      </header>

      {tasks.length === 0 ? (
        <div className="tasks-empty">
          <span className="tasks-empty__icon" aria-hidden="true">
            <ListTodo size={24} strokeWidth={1.5} />
          </span>
          <p className="tasks-empty__title">Пока ни одной задачи</p>
          <p className="tasks-empty__text">
            Добавьте дело, чтобы связать его с фокусом. Без задачи таймер тоже работает.
          </p>
        </div>
      ) : (
        <ul className="task-list">
          {tasks.map((task) => {
            const isActive = activeTaskId === task.id
            const isEditing = editingId === task.id
            const errorId = `${ids}-edit-error-${task.id}`
            return (
              <li
                key={task.id}
                className={`task${isActive ? ' task--active' : ''}${task.done ? ' task--done' : ''}${isEditing ? ' task--editing' : ''}`}
              >
                {isEditing ? (
                  <form
                    className="task__edit-form"
                    onSubmit={(event) => submitRename(event, task)}
                    noValidate
                  >
                    <label className="sr-only" htmlFor={`${ids}-edit-${task.id}`}>
                      Новое название задачи
                    </label>
                    <input
                      id={`${ids}-edit-${task.id}`}
                      className="task__edit-input"
                      value={editDraft}
                      onChange={(event) => {
                        setEditDraft(event.target.value)
                        if (editError) setEditError(null)
                      }}
                      maxLength={TASK_TITLE_MAX}
                      autoFocus
                      aria-invalid={editError ? true : undefined}
                      aria-describedby={editError ? errorId : undefined}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          event.preventDefault()
                          event.stopPropagation()
                          cancelEditing()
                        }
                      }}
                    />
                    <div className="task__edit-actions">
                      <button type="submit" className="icon-button icon-button--small" aria-label="Сохранить название" title="Сохранить">
                        <Check size={17} strokeWidth={1.9} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="icon-button icon-button--small"
                        onClick={cancelEditing}
                        aria-label="Отменить переименование"
                        title="Отменить"
                      >
                        <X size={17} strokeWidth={1.9} aria-hidden="true" />
                      </button>
                    </div>
                    {editError ? (
                      <p id={errorId} className="task__error" role="alert">
                        {editError}
                      </p>
                    ) : null}
                  </form>
                ) : (
                  <>
                    <button
                      type="button"
                      className="task__select"
                      onClick={() => onSelect(task.id)}
                      disabled={task.done}
                      aria-pressed={isActive}
                      aria-label={task.done ? `${task.title} — задача выполнена` : `${isActive ? 'Снять выбор задачи' : 'Выбрать для фокуса'}: ${task.title}`}
                      title={task.done ? 'Выполненную задачу нельзя выбрать для фокуса' : isActive ? 'Нажмите, чтобы снять выбор' : 'Выбрать для фокуса'}
                    >
                      <span className="task__marker" aria-hidden="true" />
                      <span className="task__body">
                        <span className="task__title">{task.title}</span>
                        <span className="task__meta">
                          {isActive ? <span className="task__active-label">Для фокуса</span> : null}
                          <span>{focusCountLabel(task.completedFocuses)}</span>
                        </span>
                      </span>
                    </button>
                    <div className="task__actions">
                      <button
                        type="button"
                        className={`icon-button icon-button--small task__done${task.done ? ' task__done--checked' : ''}`}
                        onClick={() => onToggleDone(task.id)}
                        aria-pressed={task.done}
                        aria-label={task.done ? `Вернуть задачу в работу: ${task.title}` : `Отметить задачу выполненной: ${task.title}`}
                        title={task.done ? 'Вернуть в работу' : 'Отметить выполненной'}
                      >
                        {task.done ? (
                          <CheckCircle2 size={18} strokeWidth={1.8} aria-hidden="true" />
                        ) : (
                          <Circle size={18} strokeWidth={1.7} aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        className="icon-button icon-button--small"
                        onClick={() => startEditing(task)}
                        aria-label={`Переименовать задачу: ${task.title}`}
                        title="Переименовать"
                      >
                        <Pencil size={16} strokeWidth={1.7} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="icon-button icon-button--small task__remove"
                        onClick={() => handleDelete(task)}
                        aria-label={`Удалить задачу: ${task.title}`}
                        title="Удалить"
                      >
                        <Trash2 size={16} strokeWidth={1.7} aria-hidden="true" />
                      </button>
                    </div>
                  </>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {deleted ? (
        <div className="tasks-undo" role="status">
          <span className="tasks-undo__text">Задача «{deleted.task.title}» удалена.</span>
          <button type="button" className="tasks-undo__button" onClick={undoDelete}>
            <Undo2 size={15} strokeWidth={1.9} aria-hidden="true" />
            Вернуть
          </button>
        </div>
      ) : null}

      <form className="task-add" onSubmit={submitNew}>
        <label className="sr-only" htmlFor={`${ids}-new`}>
          Новая задача
        </label>
        <input
          ref={addInputRef}
          id={`${ids}-new`}
          className="task-add__input"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Что нужно сделать?"
          maxLength={TASK_TITLE_MAX}
          autoComplete="off"
        />
        <button
          type="submit"
          className="task-add__button"
          disabled={!draft.trim()}
          aria-label="Добавить задачу"
          title="Добавить задачу"
        >
          <Plus size={19} strokeWidth={2} aria-hidden="true" />
        </button>
      </form>
    </section>
  )
}
