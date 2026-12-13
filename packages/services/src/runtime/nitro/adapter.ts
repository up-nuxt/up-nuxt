import { AsyncLocalStorage } from 'node:async_hooks'
import type { Definition } from '../core/definition.js'
import { createServiceContainer } from '../core/container.js'

type Registry = Readonly<Record<string, Definition>>
type Container = ReturnType<typeof createServiceContainer<Registry>>
type ErrorArguments = [error: Error, context: { tags: string[] }]
type ErrorHook = (...args: ErrorArguments) => unknown

interface NitroApp {
  readonly hooks: {
    hook(name: 'close', callback: () => Promise<void>): unknown
    callHookWith(
      caller: (hooks: readonly ErrorHook[], args: ErrorArguments) => Promise<void>,
      name: 'error',
      ...args: ErrorArguments
    ): Promise<void>
  }
}

const containers = new WeakMap<NitroApp, Container>()
// Only error-hook delivery needs async context. Service lookup uses Nitro App identity.
const reporting = new AsyncLocalStorage<true>()

function assertOutsideReport() {
  if (reporting.getStore())
    throw new Error('Nitro service access is unavailable during service error reporting.')
}

async function reportError(app: NitroApp, message: string, operation: 'rollback' | 'shutdown') {
  const diagnostic = new Error(`[up-nuxt/services] ${message}`)
  const args: ErrorArguments = [diagnostic, { tags: ['up-nuxt/services', operation] }]
  // Nitro captureError is fire-and-forget. Invoke the same error hook with an observable result.
  let delivered = false
  try {
    await reporting.run(true, () =>
      app.hooks.callHookWith(
        async (hooks, payload) => {
          const results = await Promise.allSettled(hooks.map(async (hook) => hook(...payload)))
          delivered = results.length > 0 && results.every((result) => result.status === 'fulfilled')
        },
        'error',
        ...args,
      ),
    )
  } catch {
    delivered = false
  }
  if (!delivered) console.error(`[up-nuxt/services] ${message}`)
}

export function installNitroServices(app: NitroApp, registry: Registry) {
  if (containers.has(app)) return

  const container = createServiceContainer(registry, {
    requireOwnerForCreate: true,
    reportRollbackError({ serviceId }) {
      // Application errors can contain secrets. Only the service ID crosses the Nitro hook.
      return reportError(app, `Rollback cleanup failed for service "${serviceId}".`, 'rollback')
    },
  })
  let closing: Promise<void> | undefined
  app.hooks.hook('close', () => {
    assertOutsideReport()
    closing ??= container.dispose().catch((error: unknown) => {
      const count = error instanceof AggregateError ? error.errors.length : 1
      return reportError(
        app,
        `Shutdown completed with ${count} service lifecycle error(s).`,
        'shutdown',
      )
    })
    return closing
  })
  containers.set(app, container)
}

function getContainer(getApp: () => NitroApp) {
  assertOutsideReport()
  let app: NitroApp
  try {
    app = getApp()
  } catch {
    throw new Error(
      'Nitro services are unavailable before Nitro startup. Resolve them inside a server handler or plugin callback.',
    )
  }
  const container = containers.get(app)
  if (!container) {
    throw new Error(
      'Nitro services are unavailable until the @up-nuxt/services startup plugin has run.',
    )
  }
  return container
}

export function useNitroService(getApp: () => NitroApp, id: string): unknown {
  return getContainer(getApp).use(id)
}

export function createNitroService(getApp: () => NitroApp, id: string, args: unknown[]): unknown {
  // The generated Nitro declarations pair each identifier with the exact factory tuple.
  return getContainer(getApp).create(id, ...(args as never[]))
}
