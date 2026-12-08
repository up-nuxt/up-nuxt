import type { CancelRequest, Cleanup, Instance } from './lifecycle.js'
import type { Definition, Resolution, ServiceArgs, SharedDefinition } from './definition.js'
import { isLazyDefinition, loadDefinition, runFactory } from './definition.js'
import {
  addDeferredDependency,
  assertAcyclicEdge,
  disposalOrder,
  disposeInstances,
  isClosed,
  newInstance,
} from './lifecycle.js'

type Registry = Readonly<Record<string, Definition>>
type Key<R> = Extract<keyof R, string>
type SharedKey<R> = { [K in Key<R>]: R[K] extends SharedDefinition ? K : never }[Key<R>]
type CreateRequest<R> = { [K in Key<R>]: [key: K, ...args: ServiceArgs<R[K]>] }[Key<R>]
type DefinitionRequest<D extends Definition> =
  D extends Definition ? [definition: D, ...args: ServiceArgs<D>] : never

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

interface LoadObserver<T> {
  resolve?: (value: T) => void
  reject?: (reason: unknown) => void
}

function observeLoad<T>(work: Promise<T>, observer: LoadObserver<T>) {
  // A loader can outlive its consumers. These handlers retain only the detachable observer.
  void work.then(value => observer.resolve?.(value), (error: unknown) => observer.reject?.(error))
}

export function createServiceContainer<const R extends Registry>(registry: R) {
  const definitions = new Map(Object.entries(registry))
  const labels = new Map<Definition, string>()
  for (const [label, definition] of definitions) {
    if (!labels.has(definition)) labels.set(definition, label)
  }

  const roots = new Set<Instance>()
  const shared = new Map<Definition, Initialized>()
  const pendingShared = new Map<Definition, Promise<Initialized>>()
  const cancelLoads = new Set<CancelRequest>()
  const rollbacks = new Set<Promise<void>>()
  const sharedRollbacks = new Map<Definition, Promise<void>>()
  const rollbackErrors: unknown[] = []
  const container: Container = { resolve }
  let disposal: Promise<void> | undefined
  let invokingCleanup = false

  function assertOpen(owner?: Instance) {
    if (disposal) throw new Error('The service container is disposing or disposed.')
    if (invokingCleanup) throw new Error('Cannot initialize services during container cleanup.')
    if (isClosed(owner)) throw new Error('The service owner is disposing or disposed.')
  }

  function assertNoCycle(definition: Definition, label: string, owner?: Instance) {
    for (let frame = active; frame; frame = frame.previous) {
      if (frame.instance.definition !== definition) continue
      const chain = [label]
      for (let entry = active; entry; entry = entry.previous) {
        chain.push(entry.instance.label)
        if (entry === frame) break
      }
      throw new Error(`Circular service initialization: ${chain.reverse().join(' -> ')}.`)
    }

    // A lazy child starts on a new stack but still has its original owners.
    for (let ancestor = owner; ancestor; ancestor = ancestor.owner) {
      if (ancestor.definition !== definition) continue
      const ownership = [label]
      for (let entry = owner; entry; entry = entry.owner) {
        ownership.push(entry.label)
        if (entry === ancestor) break
      }
      throw new Error(`Circular service ownership: ${ownership.reverse().join(' -> ')}.`)
    }
  }

  function invokeCleanup(callback: Cleanup) {
    const previous = active
    active = undefined
    invokingCleanup = true
    try {
      const result = callback()
      // Promise.resolve reads a custom then getter synchronously.
      if (result) return Promise.resolve(result)
    }
    finally {
      invokingCleanup = false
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
      const owned = owner.descendantRollbacks ??= new Set()
      owned.add(completed)
      owners.push(owned)
    }
    rollbacks.add(completed)
    return completed
  }

  function rollback(instance: Instance, isShared: boolean) {
    const ordered = disposalOrder([instance], false)
    for (const owned of ordered) {
      owned.closed = true
      if (owned.pendingRequests?.size) {
        const reason = new Error('The service owner is disposing or disposed.')
        for (const cancel of owned.pendingRequests) cancel(reason)
      }
    }

    const cleanup = disposeInstances(ordered, invokeCleanup, rollbackErrors)
    const pending = cleanup && trackRollback(instance, cleanup)
    const descendants = instance.descendantRollbacks
    if (isShared && (pending || descendants?.size)) {
      const completed = Promise.all([pending, ...(descendants ?? [])]).then(() => {
        sharedRollbacks.delete(instance.definition)
      })
      sharedRollbacks.set(instance.definition, completed)
    }
  }

  function initialize(
    definition: Definition,
    implementation: Parameters<typeof runFactory>[0],
    label: string,
    args: unknown[],
    isShared: boolean,
    owner?: Instance,
  ): Initialized {
    assertOpen(owner)
    const instance = newInstance(definition, label, owner)
    const previous = active
    const frame = { container, instance, previous, executing: true }
    active = frame

    let value: unknown
    try {
      try {
        value = runFactory(implementation, args)
      }
      finally {
        // Inspection of application values is outside the actual factory invocation.
        frame.executing = false
      }
      if (value !== null && (typeof value === 'object' || typeof value === 'function') && 'then' in value) {
        const then = value.then
        if (typeof then === 'function') {
          // Observe an already-started rejection without reading a custom then getter twice.
          void Promise.resolve({ then: then.bind(value) }).catch(() => {})
          throw new TypeError(`Service "${label}" must use a synchronous factory.`)
        }
      }
      assertOpen(owner)
      // A lazy child can read cached services while its owner is already published.
      if (owner && implementation !== definition) assertAcyclicEdge(owner, instance)
    }
    catch (error) {
      rollback(instance, isShared)
      throw error
    }
    finally {
      active = previous
    }

    if (owner) owner.children.push(instance)
    else roots.add(instance)
    return { instance, value }
  }

  function cancelOnClose<T>(work: Promise<T>, owner?: Instance): Promise<T> {
    const observer: LoadObserver<T> = {}
    const pending = new Promise<T>((resolve, reject) => {
      const pendingOwner = owner && (owner.pendingRequests ??= new Set())
      const detach = () => {
        observer.resolve = undefined
        observer.reject = undefined
        cancelLoads.delete(cancel)
        pendingOwner?.delete(cancel)
      }
      const cancel = (reason: unknown) => {
        detach()
        reject(reason)
      }

      observer.resolve = (value) => {
        detach()
        resolve(value)
      }
      observer.reject = cancel
      cancelLoads.add(cancel)
      pendingOwner?.add(cancel)
    })
    observeLoad(work, observer)
    return pending
  }

  function resolveLazy(
    definition: Parameters<typeof loadDefinition>[0],
    label: string,
    isShared: boolean,
    args: unknown[],
    parent?: Instance,
    cached?: Initialized,
  ) {
    const owner = isShared ? undefined : parent
    const start = () => {
      const loaded = loadDefinition(definition).catch((cause: unknown) => {
        throw new Error(`Failed to load service "${label}".`, { cause })
      })
      return cancelOnClose(loaded, owner).then((implementation) => {
        const build = () => initialize(definition, implementation, label, args, isShared, owner)
        const rollback = isShared ? sharedRollbacks.get(definition) : undefined
        return rollback ? rollback.then(build) : build()
      })
    }

    if (!isShared) {
      return start().then((result) => {
        assertOpen(owner)
        return result.value
      })
    }

    let pending = cached ? Promise.resolve(cached) : pendingShared.get(definition)
    if (!pending) {
      pending = start().then((result) => {
        assertOpen()
        shared.set(definition, result)
        return result
      }).finally(() => pendingShared.delete(definition))
      pendingShared.set(definition, pending)
    }
    return (parent ? cancelOnClose(pending, parent) : pending).then((result) => {
      assertOpen(parent)
      if (parent) addDeferredDependency(parent, result.instance)
      return result.value
    })
  }

  function resolve(definition: Definition, isShared: boolean, args: unknown[], parent?: Instance) {
    assertOpen(parent)
    const label = labels.get(definition)
    if (label === undefined) throw new Error('Service definition is missing from this container.')
    const owner = isShared ? undefined : parent
    let result = isShared ? shared.get(definition) : undefined
    if (!result) assertNoCycle(definition, label, owner)

    if (isLazyDefinition(definition)) {
      const pending = resolveLazy(definition, label, isShared, args, parent, result)
      // A factory can fail before it can return its request to a caller.
      if (parent) void pending.catch(() => {})
      return pending
    }

    if (!result) {
      if (isShared && sharedRollbacks.has(definition)) {
        throw new Error(`Service "${label}" is still rolling back a failed initialization.`)
      }
      result = initialize(definition, definition, label, args, isShared, owner)
      if (isShared) shared.set(definition, result)
    }
    if (isShared) parent?.dependencies.add(result.instance)
    return result.value
  }

  function resolveKey(key: string, isShared: boolean, args: unknown[]) {
    assertOpen()
    if (active && active.container !== container) {
      throw new Error('Cannot resolve services from another container during initialization.')
    }
    if (active && !active.executing) {
      throw new Error('Cannot resolve services while validating a factory result.')
    }
    const definition = definitions.get(key)
    if (!definition) throw new Error(`Unknown service "${key}".`)
    return resolve(definition, isShared, args, active?.instance)
  }

  function dispose(): Promise<void> {
    if (invokingCleanup) {
      throw new Error('A service cleanup cannot dispose its own container.')
    }
    disposal ??= Promise.resolve().then(async () => {
      if (cancelLoads.size) {
        const error = new Error('The service container is disposing or disposed.')
        for (const cancel of cancelLoads) cancel(error)
        cancelLoads.clear()
      }
      await Promise.all(rollbacks)
      const ordered = disposalOrder(roots, true)
      pendingShared.clear()
      sharedRollbacks.clear()
      shared.clear()
      definitions.clear()
      labels.clear()
      roots.clear()
      const errors = rollbackErrors.splice(0)
      await disposeInstances(ordered, invokeCleanup, errors)
      if (errors.length) throw new AggregateError(errors, 'Service cleanup failed.')
    })
    return disposal
  }

  // The key carries the same definition type as the registry entry resolved at runtime.
  return {
    use<K extends SharedKey<R>>(key: K): Resolution<R[K]> {
      return resolveKey(key, true, []) as Resolution<R[K]>
    },
    create<Request extends CreateRequest<R>>(...[key, ...args]: Request): Resolution<R[Request[0] & Key<R>]> {
      return resolveKey(key, false, args) as Resolution<R[Request[0] & Key<R>]>
    },
    dispose,
  }
}
