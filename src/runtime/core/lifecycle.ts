import type { Definition } from './definition.js'

export type Cleanup = () => void | PromiseLike<void>
export type CancelRequest = (reason: Error) => void

export interface Instance {
  readonly definition: Definition
  readonly label: string
  readonly callbacks: Cleanup[]
  readonly children: Instance[]
  readonly dependencies: Set<Instance>
  readonly owner?: Instance
  pendingRequests?: Set<CancelRequest>
  descendantRollbacks?: Set<Promise<void>>
  closed: boolean
}

export function newInstance(definition: Definition, label: string, owner?: Instance): Instance {
  return {
    definition,
    label,
    owner,
    callbacks: [],
    children: [],
    dependencies: new Set(),
    closed: false,
  }
}

export function isClosed(instance: Instance | undefined): boolean {
  for (let current = instance; current; current = current.owner) {
    if (current.closed) return true
  }
  return false
}

export function assertAcyclicEdge(consumer: Instance, dependency: Instance) {
  const previous = new Map<Instance, Instance | undefined>([[dependency, undefined]])
  const pending = [dependency]
  for (let instance = pending.pop(); instance; instance = pending.pop()) {
    if (instance === consumer) {
      const path: string[] = []
      for (let current: Instance | undefined = consumer; current; current = previous.get(current)) {
        path.push(current.label)
      }
      throw new Error(`Circular service dependency: ${[consumer.label, ...path.reverse()].join(' -> ')}.`)
    }

    for (const edges of [instance.children, instance.dependencies]) {
      for (const next of edges) {
        if (previous.has(next)) continue
        previous.set(next, instance)
        pending.push(next)
      }
    }
  }

}

export function addDeferredDependency(consumer: Instance, dependency: Instance) {
  if (consumer.dependencies.has(dependency)) return
  assertAcyclicEdge(consumer, dependency)
  consumer.dependencies.add(dependency)
}

export function disposalOrder(roots: Iterable<Instance>, includeShared: boolean): Instance[] {
  const visited = new Set<Instance>()
  const ordered: Instance[] = []

  function* edges(instance: Instance) {
    yield* instance.children
    if (includeShared) yield* instance.dependencies
  }

  for (const root of roots) {
    if (visited.has(root)) continue
    const stack = [{ instance: root, edges: edges(root) }]
    visited.add(root)

    for (let frame = stack.at(-1); frame; frame = stack.at(-1)) {
      const next = frame.edges.next()
      if (next.done) {
        ordered.push(frame.instance)
        stack.pop()
      }
      else if (!visited.has(next.value)) {
        visited.add(next.value)
        stack.push({ instance: next.value, edges: edges(next.value) })
      }
    }
  }

  return ordered.reverse()
}

function* takeCleanups(instances: Instance[]) {
  for (const instance of instances) {
    instance.closed = true
    instance.children.length = 0
    instance.dependencies.clear()
    let callback = instance.callbacks.pop()
    while (callback) {
      yield callback
      callback = instance.callbacks.pop()
    }
  }
}

export function disposeInstances(
  instances: Instance[],
  invoke: (callback: Cleanup) => void | Promise<void>,
  errors: unknown[],
): void | Promise<void> {
  const cleanups = takeCleanups(instances)

  function drain(): void | Promise<void> {
    for (let next = cleanups.next(); !next.done; next = cleanups.next()) {
      try {
        const pending = invoke(next.value)
        if (pending) {
          return pending.catch((error: unknown) => {
            errors.push(error)
          }).then(drain)
        }
      }
      catch (error) {
        errors.push(error)
      }
    }
  }

  return drain()
}
