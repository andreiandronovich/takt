let counter = 0

/** Локальный идентификатор без сетевых запросов. */
export function makeId(prefix: string): string {
  counter += 1
  const c = globalThis.crypto
  if (c && typeof c.randomUUID === 'function') {
    return `${prefix}-${c.randomUUID()}`
  }
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}
