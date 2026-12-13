import { effect, effectScope, getCurrentScope } from 'vue'
import type { App, EffectScope } from 'vue'
import { createServiceContainer } from '../core/container.js'
import type { Definition } from '../core/definition.js'

type Registry = Readonly<Record<string, Definition>>
type Container = ReturnType<typeof createServiceContainer<Registry>>

interface NuxtApp {
  readonly vueApp: App
  readonly _scope: EffectScope
}

type GetApp = () => NuxtApp | null
const containers = new WeakMap<NuxtApp, Container>()

export function installAppServices(
  app: NuxtApp,
  registry: Registry,
  bindClose: (close: () => Promise<void>) => void,
) {
  if (containers.has(app)) return
  let reporting = false

  function report(message: string) {
    if (reporting) return
    reporting = true
    const diagnostic = `[up-nuxt/services] ${message}`
    try {
      console.error(diagnostic)
    } catch {
      console.warn(diagnostic)
    } finally {
      reporting = false
    }
  }

  const container = createServiceContainer(registry, {
    runInScope(factory, setStop) {
      const scope = effectScope(true)
      setStop(() => scope.stop())
      // The accessor already has Nuxt context. SSR runWithContext returns a Promise.
      return scope.run(factory)
    },
    reportRollbackError({ serviceId }) {
      report(`Nuxt App rollback cleanup failed for service "${serviceId}".`)
    },
    reportDisposalError({ serviceId }) {
      report(`Nuxt App disposal failed for service "${serviceId}".`)
    },
  })
  containers.set(app, container)
  let closing: Promise<void> | undefined
  bindClose(() => {
    closing ??= container.dispose().catch(() => {
      try {
        report('Nuxt App shutdown completed with undelivered service cleanup errors.')
      } catch {
        /* The diagnostic sink is unavailable. */
      }
    })
    return closing
  })
}

function requireApp(getApp: GetApp) {
  const app = getApp()
  if (!app)
    throw new Error(
      'Nuxt App services require an active Nuxt App context. Resolve them in setup, a Nuxt plugin, middleware, or runWithContext().',
    )
  return app
}

function requireContainer(app: NuxtApp) {
  const container = containers.get(app)
  if (!container)
    throw new Error(
      'Nuxt App services are unavailable until the up-nuxt/services:app plugin has run. Declare it in your plugin dependsOn.',
    )
  return container
}

export function useAppService(getApp: GetApp, id: string): unknown {
  return requireContainer(requireApp(getApp)).use(id)
}

export function createAppService(getApp: GetApp, id: string, args: unknown[]): unknown {
  const app = requireApp(getApp)
  const container = requireContainer(app)
  const owner = getCurrentScope()
  // runWithContext and plugins can enter Nuxt's app-wide scope without an independent owner.
  return container.createScoped(
    id,
    args,
    owner?.active && owner !== app._scope
      ? (dispose) => {
          if (!owner.active)
            throw new Error('The Vue Effect Scope stopped during service initialization.')
          // Vue stops owner effects before running native scope cleanup callbacks.
          owner.run(() => effect(() => {}, { onStop: dispose }))
        }
      : undefined,
  )
}
