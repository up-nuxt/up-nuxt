import type { Cleanup, Instance } from './lifecycle.js'
import type { Definition, Resolution, ServiceArgs, SharedDefinition } from './definition.js'
import { runFactory } from './definition.js'
import { disposalOrder, disposeInstances, newInstance } from './lifecycle.js'

type Registry = Readonly<Record<string, Definition>>
type Key<R> = Extract<keyof R, string>
type SharedKey<R> = { [K in Key<R>]: R[K] extends SharedDefinition ? K : never }[Key<R>]
type CreateRequest<R> = { [K in Key<R>]: [key: K, ...args: ServiceArgs<R[K]>] }[Key<R>]
type DefinitionRequest<D extends Definition> = D extends Definition
  ? [definition: D, ...args: ServiceArgs<D>]
  : never

interface Initialized {
  readonly instance: Instance
  readonly value: unknown
}

interface Container {
  resolve: (definition: Definition, shared: boolean, args: unknown[], parent?: Instance) => unknown
}

interface Frame {
  readonly container: Container
  readonly instance: Instance
  readonly previous?: Frame
  executing: boolean
}

interface RollbackFailure {
  readonly serviceId: string
  readonly initializationError: unknown
  readonly error: unknown
}

interface ContainerOptions {
  readonly requireOwnerForCreate?: boolean
  readonly runInScope?: (factory: () => unknown, setStop: (stop: () => void) => void) => unknown
  readonly reportRollbackError?: (failure: RollbackFailure) => void | PromiseLike<void>
  readonly reportDisposalError?: (failure: { serviceId: string; error: unknown }) => void
}

type OwnInstance = (dispose: () => void) => void

// Only the synchronous factory call stack is ambient. Containers and cached values are explicit.
let active: Frame | undefined

function currentFrame(operation: string): Frame {
  if (!active?.executing) {
    throw new Error(`${operation}() requires a synchronous service factory.`)
  }
  return active
}

// The definition identifies the exact factory and result behind the erased resolver.
export function useService<D extends SharedDefinition>(definition: D): Resolution<D> {
  const { container, instance } = currentFrame('useService')
  return container.resolve(definition, true, [], instance) as Resolution<D>
}

export function createService<D extends Definition>(
  ...[definition, ...args]: [D, ...ServiceArgs<D>] & NoInfer<DefinitionRequest<D>>
): Resolution<D> {
  const { container, instance } = currentFrame('createService')
  return container.resolve(definition, false, args, instance) as Resolution<D>
}

export function onServiceDispose(callback: Cleanup): void {
  const { instance } = currentFrame('onServiceDispose')
  if (typeof callback !== 'function') {
    throw new TypeError('onServiceDispose() requires a cleanup callback.')
  }
  instance.callbacks.push(callback)
}

export function createServiceContainer<const R extends Registry>(
  registry: R,
  options?: ContainerOptions,
) {
  const definitions = new Map(Object.entries(registry))
  const labels = new Map<Definition, string>()
  for (const [label, definition] of definitions) {
    if (!labels.has(definition)) labels.set(definition, label)
  }

  const roots = new Set<Instance>()
  const shared = new Map<Definition, Initialized>()
  const rollbacks = new Set<Promise<void>>()
  const sharedRollbacks = new Set<Definition>()
  const rollbackErrors: unknown[] = []
  const pendingReports = new Set<Promise<void>>()
  const individualDisposals = new Set<Promise<void>>()
  const disposalErrors: unknown[] = []
  const container: Container = { resolve }
  let disposal: Promise<void> | undefined
  let invokingCleanup = false
  let reportingError = false

  function assertOpen() {
    if (disposal) throw new Error('The service container is disposing or disposed.')
    if (invokingCleanup) throw new Error('Cannot initialize services during container cleanup.')
    if (reportingError) throw new Error('Cannot resolve services during rollback error reporting.')
  }

  function assertNoCycle(definition: Definition, label: string) {
    for (let frame = active; frame; frame = frame.previous) {
      if (frame.instance.definition !== definition) continue
      const chain = [label]
      for (let entry = active; entry; entry = entry.previous) {
        chain.push(entry.instance.label)
        if (entry === frame) break
      }
      throw new Error(`Circular service initialization: ${chain.reverse().join(' -> ')}.`)
    }
  }

  function invokeCleanup(callback: Cleanup) {
    const previous = active
    const wasCleaning = invokingCleanup
    active = undefined
    invokingCleanup = true
    try {
      const result = callback()
      // Promise.resolve reads a custom then getter synchronously.
      if (result) return Promise.resolve(result)
    } finally {
      invokingCleanup = wasCleaning
      active = previous
    }
  }

  function stopInstances(
    instances: Instance[],
    onError: (error: unknown, serviceId: string) => void,
  ) {
    for (const instance of instances) {
      instance.detachOwner?.()
      const stop = instance.stop
      instance.stop = undefined
      if (!stop) continue
      try {
        invokeCleanup(stop)
      } catch (error) {
        onError(error, instance.label)
      }
    }
  }

  function reportDisposalError(error: unknown, serviceId: string) {
    const previous = active
    active = undefined
    reportingError = true
    try {
      if (options?.reportDisposalError) options.reportDisposalError({ error, serviceId })
      else disposalErrors.push(error)
    } catch (reportError) {
      disposalErrors.push(
        new AggregateError(
          [error, reportError],
          `Disposal error reporting failed for service "${serviceId}".`,
        ),
      )
    } finally {
      reportingError = false
      active = previous
    }
  }

  function trackRollback(instance: Instance, pending: Promise<void>) {
    const owners: Set<Promise<void>>[] = []
    const completed = pending.finally(() => {
      for (const owner of owners) owner.delete(completed)
      rollbacks.delete(completed)
    })
    for (let owner = instance.owner; owner; owner = owner.owner) {
      const owned = (owner.descendantRollbacks ??= new Set())
      owned.add(completed)
      owners.push(owned)
    }
    rollbacks.add(completed)
    return completed
  }

  function reportRollbackError(error: unknown, serviceId: string, initializationError: unknown) {
    const report = options?.reportRollbackError
    if (!report) {
      rollbackErrors.push(error)
      return
    }

    const retain = (reportError: unknown) => {
      rollbackErrors.push(
        new AggregateError(
          [error, reportError],
          `Rollback error reporting failed for service "${serviceId}".`,
        ),
      )
    }
    const previous = active
    active = undefined
    reportingError = true
    try {
      const result = report({ serviceId, initializationError, error })
      if (result) {
        const pending = Promise.resolve(result)
          .catch(retain)
          .finally(() => pendingReports.delete(pending))
        pendingReports.add(pending)
      }
    } catch (reportError) {
      retain(reportError)
    } finally {
      reportingError = false
      active = previous
    }
  }

  function rollback(instance: Instance, isShared: boolean, initializationError: unknown) {
    const ordered = disposalOrder([instance], false)
    const onError = (error: unknown, serviceId: string) => {
      reportRollbackError(error, serviceId, initializationError)
    }
    stopInstances(ordered, onError)
    const cleanup = disposeInstances(ordered, invokeCleanup, onError)
    const pending = cleanup && trackRollback(instance, cleanup)
    const descendants = instance.descendantRollbacks
    if (isShared && (pending || descendants?.size)) {
      sharedRollbacks.add(instance.definition)
      void Promise.all([pending, ...(descendants ?? [])]).then(() => {
        sharedRollbacks.delete(instance.definition)
      })
    }
  }

  function initialize(
    definition: Definition,
    label: string,
    args: unknown[],
    isShared: boolean,
    owner?: Instance,
  ): Initialized {
    assertOpen()
    const instance = newInstance(definition, label, owner)
    const previous = active
    const frame = { container, instance, previous, executing: true }
    active = frame

    let value: unknown
    try {
      try {
        const run = () => runFactory(definition, args)
        value = options?.runInScope
          ? options.runInScope(run, (stop) => {
              instance.stop = stop
            })
          : run()
      } finally {
        // Inspection of application values is outside the actual factory invocation.
        frame.executing = false
      }
      if (
        value !== null &&
        (typeof value === 'object' || typeof value === 'function') &&
        'then' in value
      ) {
        const then = value.then
        if (typeof then === 'function') {
          // Observe an already-started rejection without reading a custom then getter twice.
          // oxlint-disable-next-line unicorn/no-thenable -- Preserve the original receiver of the captured method.
          void Promise.resolve({ then: then.bind(value) }).catch(() => {})
          throw new TypeError(`Service "${label}" must use a synchronous factory.`)
        }
      }
      assertOpen()
    } catch (error) {
      rollback(instance, isShared, error)
      throw error
    } finally {
      active = previous
    }

    if (owner) owner.children.push(instance)
    else roots.add(instance)
    return { instance, value }
  }

  function resolve(definition: Definition, isShared: boolean, args: unknown[], parent?: Instance) {
    assertOpen()
    const label = labels.get(definition)
    if (label === undefined) throw new Error('Service definition is missing from this container.')
    const owner = isShared ? undefined : parent
    let result = isShared ? shared.get(definition) : undefined

    if (!result) {
      assertNoCycle(definition, label)
      if (isShared && sharedRollbacks.has(definition)) {
        throw new Error(`Service "${label}" is still rolling back a failed initialization.`)
      }
      result = initialize(definition, label, args, isShared, owner)
      if (isShared) shared.set(definition, result)
    }
    if (isShared) parent?.dependencies.add(result.instance)
    return result.value
  }

  function resolveKey(key: string, isShared: boolean, args: unknown[], own?: OwnInstance) {
    assertOpen()
    if (active && active.container !== container) {
      throw new Error('Cannot resolve services from another container during initialization.')
    }
    if (active && !active.executing) {
      throw new Error('Cannot resolve services while validating a factory result.')
    }
    if (!isShared && options?.requireOwnerForCreate && !active) {
      throw new Error(
        'Independent Nitro services require an active service factory owner. Create the service inside defineService().',
      )
    }
    const definition = definitions.get(key)
    if (!definition) throw new Error(`Unknown service "${key}" in the current runtime.`)
    if (!isShared && options?.runInScope && !active) {
      if (!own)
        throw new Error(
          'Independent Nuxt App services require an active Vue Effect Scope or service factory.',
        )
      const { instance, value } = initialize(definition, labels.get(definition)!, args, false)
      let end: (() => void) | undefined = () => disposeIndependent(instance)
      instance.detachOwner = () => {
        end = undefined
      }
      try {
        own(() => end?.())
      } catch (error) {
        disposeIndependent(instance)
        throw error
      }
      return value
    }
    return resolve(definition, isShared, args, active?.instance)
  }

  function disposeIndependent(instance: Instance) {
    if (disposal || !roots.delete(instance)) return
    const ordered = disposalOrder([instance], false)
    const pending = Promise.resolve()
      .then(async () => {
        await Promise.all(instance.descendantRollbacks ?? [])
        await disposeInstances(ordered, invokeCleanup, reportDisposalError)
      })
      .finally(() => individualDisposals.delete(pending))
    individualDisposals.add(pending)
    stopInstances(ordered, reportDisposalError)
  }

  function dispose(): Promise<void> {
    if (invokingCleanup) {
      throw new Error('A service cleanup cannot dispose its own container.')
    }
    if (reportingError) {
      throw new Error('Cannot dispose the service container during rollback error reporting.')
    }
    if (disposal) return disposal
    const ordered = disposalOrder(roots, true)
    const errors: unknown[] = []
    const onError = (error: unknown, serviceId: string) => {
      if (options?.reportDisposalError) reportDisposalError(error, serviceId)
      else errors.push(error)
    }
    disposal = Promise.resolve().then(async () => {
      await Promise.all(rollbacks)
      await Promise.all(individualDisposals)
      sharedRollbacks.clear()
      shared.clear()
      definitions.clear()
      labels.clear()
      roots.clear()
      await disposeInstances(ordered, invokeCleanup, onError)
      await Promise.all(pendingReports)
      if (rollbackErrors.length || disposalErrors.length || errors.length) {
        throw new AggregateError(
          [...rollbackErrors.splice(0), ...disposalErrors.splice(0), ...errors],
          'Service cleanup failed.',
        )
      }
    })
    if (options?.runInScope) stopInstances(ordered, onError)
    return disposal
  }

  // The key carries the same definition type as the registry entry resolved at runtime.
  return {
    use<K extends SharedKey<R>>(key: K): Resolution<R[K]> {
      return resolveKey(key, true, []) as Resolution<R[K]>
    },
    create<Request extends CreateRequest<R>>(
      ...[key, ...args]: Request
    ): Resolution<R[Request[0] & Key<R>]> {
      return resolveKey(key, false, args) as Resolution<R[Request[0] & Key<R>]>
    },
    createScoped(key: Key<R>, args: unknown[], own?: OwnInstance): unknown {
      return resolveKey(key, false, args, own)
    },
    dispose,
  }
}
