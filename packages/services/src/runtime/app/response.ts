// Nitro and the Nuxt SSR bundle can evaluate separate copies of this module.
const cleanupKey = Symbol.for('@up-nuxt/services:ssr-app-cleanup')

type Cleanup = () => Promise<void>
interface Response {
  readonly destroyed?: boolean
  readonly writableFinished?: boolean
  once?: (event: 'finish' | 'close', callback: () => void) => unknown
  removeListener?: (event: 'finish' | 'close', callback: () => void) => unknown
}
interface Event {
  readonly node?: { readonly res?: Response }
  [cleanupKey]?: {
    readonly apps: Set<Cleanup>
    close: () => Promise<void>
    closed: boolean
  }
}

function responseCleanup(event: Event) {
  if (event[cleanupKey]) return event[cleanupKey]
  const apps = new Set<Cleanup>()
  const response = event.node?.res
  let pending: Promise<void> | undefined
  let finished: ReturnType<typeof setImmediate> | undefined

  function finish() {
    // Let H3 reach its awaited afterResponse hook before the Node fallback.
    finished ??= setImmediate(() => { void close() })
  }

  function disconnect() {
    if (response?.writableFinished) {
      finish()
      return
    }
    void close()
  }

  function close() {
    if (pending) return pending
    state.closed = true
    if (finished !== undefined) clearImmediate(finished)
    response?.removeListener?.('finish', finish)
    response?.removeListener?.('close', disconnect)
    const cleanups = [...apps]
    apps.clear()
    const completion = Promise.withResolvers<undefined>()
    pending = completion.promise
    const results = cleanups.map(async cleanup => cleanup())
    void Promise.allSettled(results).then(() => completion.resolve(undefined))
    return pending
  }

  const state = { apps, close, closed: false }
  event[cleanupKey] = state
  if (response?.destroyed || response?.writableFinished) void close()
  else {
    response?.once?.('finish', finish)
    response?.once?.('close', disconnect)
  }
  return state
}

export function bindSsrClose(event: object, close: Cleanup) {
  const state = responseCleanup(event)
  if (state.closed) void close()
  else state.apps.add(close)
}

export function closeSsrApps(event: object) {
  return responseCleanup(event).close()
}
