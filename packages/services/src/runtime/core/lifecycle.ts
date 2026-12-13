import type { Definition } from './definition.js'

export type Cleanup = () => void | PromiseLike<void>

export interface Instance {
  readonly definition: Definition
  readonly label: string
  readonly callbacks: Cleanup[]
  readonly children: Instance[]
  readonly dependencies: Set<Instance>
  readonly owner?: Instance
  stop?: () => void
  detachOwner?: () => void
  descendantRollbacks?: Set<Promise<void>>
}

export function newInstance(definition: Definition, label: string, owner?: Instance): Instance {
  return {
    definition,
    label,
    owner,
    callbacks: [],
    children: [],
    dependencies: new Set(),
  }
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
      } else if (!visited.has(next.value)) {
        visited.add(next.value)
        stack.push({ instance: next.value, edges: edges(next.value) })
      }
    }
  }

  return ordered.reverse()
}

function* takeCleanups(instances: Instance[]) {
  for (const instance of instances) {
    instance.children.length = 0
    instance.dependencies.clear()
    let callback = instance.callbacks.pop()
    while (callback) {
      yield { callback, serviceId: instance.label }
      callback = instance.callbacks.pop()
    }
  }
}

export function disposeInstances(
  instances: Instance[],
  invoke: (callback: Cleanup) => void | Promise<void>,
  onError: (error: unknown, serviceId: string) => void,
): void | Promise<void> {
  const cleanups = takeCleanups(instances)

  function drain(): void | Promise<void> {
    for (let next = cleanups.next(); !next.done; next = cleanups.next()) {
      const { callback, serviceId } = next.value
      try {
        const pending = invoke(callback)
        if (pending) {
          return pending
            .catch((error: unknown) => {
              onError(error, serviceId)
            })
            .then(drain)
        }
      } catch (error) {
        onError(error, serviceId)
      }
    }
  }

  return drain()
}
