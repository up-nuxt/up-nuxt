import { expect, it, vi } from 'vitest'
import type { ServiceDefinition } from '../../src/runtime/core/definition.js'
import { createServiceContainer } from '../../src/runtime/core/container.js'
import {
  createService,
  defineService,
  onServiceDispose,
  useService,
} from '../../src/runtime/index.js'

function withGetter<Key extends PropertyKey, Value>(
  key: Key,
  get: () => Value,
): Readonly<Record<Key, Value>> {
  return Object.defineProperty({}, key, { configurable: true, enumerable: true, get }) as Readonly<
    Record<Key, Value>
  >
}

it('rolls back a synchronous initialization cycle through an owned child and shared dependency', async () => {
  const calls: string[] = []
  const parent: ServiceDefinition<[], void> = defineService(() => {
    onServiceDispose(() => {
      calls.push('parent')
    })
    createService(child)
  })
  const intermediate = defineService(() => {
    onServiceDispose(() => {
      calls.push('intermediate')
    })
    useService(parent)
  })
  const child = defineService(() => {
    onServiceDispose(() => {
      calls.push('child')
    })
    useService(intermediate)
  })
  const container = createServiceContainer({ parent, child, intermediate })

  expect(() => container.use('parent')).toThrow('parent -> child -> intermediate -> parent')
  expect(calls).toEqual(['intermediate', 'child', 'parent'])
  await container.dispose()
  expect(calls).toEqual(['intermediate', 'child', 'parent'])
})

it('allows an independent factory to read its own already-initialized shared definition', async () => {
  const reused = { value: 42 }
  const definition: ServiceDefinition<[reusing?: boolean], typeof reused> = defineService(
    (reusing = false) => (reusing ? useService(definition) : reused),
  )
  const container = createServiceContainer({ definition })
  expect(container.use('definition')).toBe(reused)
  expect(container.create('definition', true)).toBe(reused)
  await container.dispose()
})

it('blocks retry of a failed shared ancestor while its failed independent descendant is rolling back', async () => {
  const gate = Promise.withResolvers<undefined>()
  const started = Promise.withResolvers<undefined>()
  const original = new Error('descendant failure')
  let locked = false
  let attempts = 0
  const leaf = defineService(() => {
    if (locked) throw new Error('resource is locked')
    if (++attempts === 1) {
      locked = true
      onServiceDispose(async () => {
        started.resolve(undefined)
        await gate.promise
        locked = false
      })
      throw original
    }
    return 42
  })
  const middle = defineService(() => createService(leaf))
  const root = defineService(() => createService(middle))
  const container = createServiceContainer({ root, middle, leaf })
  try {
    try {
      container.use('root')
      expect.unreachable('The first attempt must fail')
    } catch (error) {
      expect(error).toBe(original)
    }
    await started.promise
    expect(() => container.use('root')).toThrow('still rolling back')
    expect(attempts).toBe(1)
  } finally {
    gate.resolve(undefined)
  }
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(container.use('root')).toBe(42)
  await container.dispose()
})

it('releases only the failed owner’s child across containers that use the same definition', async () => {
  const cleaned: number[] = []
  let nextId = 0
  const resource = defineService(() => {
    const id = ++nextId
    onServiceDispose(() => {
      cleaned.push(id)
    })
    return { id }
  })
  const failure = new Error('owner failed')
  const owner = defineService(() => {
    expect(useService(resource)).toBe(shared)
    createService(resource)
    throw failure
  })
  const container = createServiceContainer({ owner, resource })
  const foreign = createServiceContainer({ resource })
  const shared = container.use('resource')
  const foreignShared = foreign.use('resource')

  expect(() => container.use('owner')).toThrow(failure)
  expect(cleaned).toEqual([3])
  expect(container.use('resource')).toBe(shared)
  expect(foreign.use('resource')).toBe(foreignShared)
  await foreign.dispose()
  expect(cleaned).toEqual([3, 2])
  await container.dispose()
  expect(cleaned).toEqual([3, 2, 1])
})

it('does not expose the surrounding factory through cleanup thenable inspection', async () => {
  const registered = vi.fn()
  const then = vi.fn((resolve?: (() => unknown) | null) => resolve?.())
  const cleanup = withGetter('then', () => {
    onServiceDispose(registered)
    return then
  }) as PromiseLike<void>
  const child = defineService(() => {
    onServiceDispose(() => cleanup)
    throw new Error('init failed')
  })
  const root = defineService(() => {
    expect(() => createService(child)).toThrow('init failed')
    return 42
  })
  const container = createServiceContainer({ child, root })
  expect(container.use('root')).toBe(42)
  await expect(container.dispose()).rejects.toMatchObject({
    errors: [
      expect.objectContaining({ message: expect.stringContaining('synchronous service factory') }),
    ],
  })
  expect(then).not.toHaveBeenCalled()
  expect(registered).not.toHaveBeenCalled()
})

it('does not expose factory context while checking the returned value for a then method', async () => {
  const registered = vi.fn()
  const getThen = vi.fn(() => {
    expect(() => onServiceDispose(registered)).toThrow('synchronous service factory')
    return undefined
  })
  const service = defineService(() => withGetter('then', getThen))
  const container = createServiceContainer({ service })
  const value = container.use('service')
  expect(getThen).toHaveBeenCalledOnce()
  expect(value.then).toBeUndefined()
  await container.dispose()
  expect(registered).not.toHaveBeenCalled()
})

it('rejects reentrant keyed resolution while inspecting a factory result', async () => {
  const inspected = vi.fn()
  const service = defineService(() =>
    withGetter('then', () => {
      inspected()
      expect(() => container.use('service')).toThrow('validating a factory result')
      return undefined
    }),
  )
  const container = createServiceContainer({ service })
  expect(container.use('service')).toBe(container.use('service'))
  expect(inspected).toHaveBeenCalledOnce()
  await container.dispose()
})

it('shares registry aliases and tracks identical returned functions as separate owned instances', async () => {
  const value = () => 42
  const cleanup = vi.fn()
  const factory = vi.fn(() => {
    onServiceDispose(cleanup)
    return value
  })
  const definition = defineService(factory)
  const container = createServiceContainer({ canonical: definition, alias: definition })
  expect(container.use('canonical')).toBe(value)
  expect(container.use('alias')).toBe(value)
  expect(container.create('alias')).toBe(value)
  expect(container.create('canonical')).toBe(value)
  expect(factory).toHaveBeenCalledTimes(3)
  await container.dispose()
  expect(cleanup).toHaveBeenCalledTimes(3)
})

it('detects an initialization cycle through a registry alias and permits retry', async () => {
  let first = true
  const definition = defineService(() => {
    if (first) {
      first = false
      container.use('alias')
    }
    return 42
  })
  const container = createServiceContainer({ canonical: definition, alias: definition })
  expect(() => container.use('canonical')).toThrow('canonical -> canonical')
  expect(container.use('alias')).toBe(42)
  await container.dispose()
})

it('cannot carry synchronous factory context into a scheduled microtask or suspended cleanup', async () => {
  const microtask = Promise.withResolvers<unknown>()
  const cleanupStarted = Promise.withResolvers<undefined>()
  const gate = Promise.withResolvers<undefined>()
  const observed = Promise.withResolvers<unknown>()
  const target = defineService(() => 42)
  const root = defineService(() => {
    queueMicrotask(() => {
      try {
        microtask.resolve(createService(target))
      } catch (error) {
        microtask.resolve(error)
      }
    })
    onServiceDispose(async () => {
      cleanupStarted.resolve(undefined)
      await gate.promise
      // An async callback that awaited this exact promise would await itself.
      observed.resolve({ joined: container.dispose() })
      expect(() => useService(target)).toThrow('synchronous service factory')
    })
  })
  const container = createServiceContainer({ root, target })
  const foreign = createServiceContainer({ root: defineService(() => useService(target)), target })
  container.use('root')
  expect(foreign.use('root')).toBe(42)
  await expect(microtask.promise).resolves.toMatchObject({
    message: expect.stringContaining('synchronous service factory'),
  })

  const disposal = container.dispose()
  await cleanupStarted.promise
  expect(container.dispose()).toBe(disposal)
  gate.resolve(undefined)
  await expect(observed.promise).resolves.toEqual({ joined: disposal })
  await Promise.all([disposal, foreign.dispose()])
})

it('keeps a shared diamond live until all of its consumers and owned children are drained', async () => {
  const calls: string[] = []
  const dependency = defineService(() => {
    onServiceDispose(() => {
      calls.push('dependency')
    })
  })
  const child = defineService(() => {
    useService(dependency)
    onServiceDispose(() => {
      calls.push('child')
    })
  })
  const grandchildOwner = defineService(() => {
    createService(child)
    onServiceDispose(() => {
      calls.push('child-owner')
    })
  })
  const left = defineService(() => {
    useService(dependency)
    createService(grandchildOwner)
    onServiceDispose(() => {
      calls.push('left')
    })
  })
  const right = defineService(() => {
    useService(dependency)
    onServiceDispose(() => {
      calls.push('right')
    })
  })
  const top = defineService(() => {
    useService(left)
    useService(right)
    onServiceDispose(() => {
      calls.push('top')
    })
  })
  const disconnected = defineService(() => {
    onServiceDispose(() => {
      calls.push('disconnected')
    })
  })
  const container = createServiceContainer({
    top,
    left,
    right,
    dependency,
    child,
    grandchildOwner,
    disconnected,
  })
  container.use('top')
  container.use('disconnected')
  await container.dispose()
  const orderedEdges = [
    ['top', 'left'],
    ['top', 'right'],
    ['left', 'child-owner'],
    ['child-owner', 'child'],
    ['child', 'dependency'],
    ['right', 'dependency'],
  ] as const
  expect(calls.toSorted()).toEqual([
    'child',
    'child-owner',
    'dependency',
    'disconnected',
    'left',
    'right',
    'top',
  ])
  for (const [before, after] of orderedEdges) {
    expect(calls.indexOf(before)).toBeLessThan(calls.indexOf(after))
  }
})

it('publishes the shared result before a factory’s queued shutdown runs', async () => {
  const requested = Promise.withResolvers<{ disposal: Promise<void> }>()
  const cleanup = vi.fn()
  const factory = vi.fn(() => {
    onServiceDispose(cleanup)
    queueMicrotask(() => requested.resolve({ disposal: container.dispose() }))
    return {}
  })
  const service = defineService(factory)
  const container = createServiceContainer({ service, alias: service })

  const shared = container.use('service')
  expect(container.use('alias')).toBe(shared)
  expect(factory).toHaveBeenCalledOnce()
  const { disposal } = await requested.promise
  await disposal
  expect(cleanup).toHaveBeenCalledOnce()
  expect(() => container.use('alias')).toThrow('disposed')
})

it('isolates overlapping shutdowns of containers that share a definition', async () => {
  const gate = Promise.withResolvers<undefined>()
  const failure = new Error('initialization failed')
  const factory = vi
    .fn(() => ({}))
    .mockImplementationOnce(() => {
      onServiceDispose(() => gate.promise)
      throw failure
    })
  const service = defineService(factory)
  const first = createServiceContainer({ service })
  const second = createServiceContainer({ service })
  const live = createServiceContainer({ service })

  expect(() => first.use('service')).toThrow(failure)
  expect(() => first.use('service')).toThrow('still rolling back')
  const shared = live.use('service')
  expect(second.use('service')).not.toBe(shared)
  const firstDisposal = first.dispose()
  const firstFinished = vi.fn()
  void firstDisposal.then(firstFinished)
  try {
    await second.dispose()
    expect(firstFinished).not.toHaveBeenCalled()
    expect(live.use('service')).toBe(shared)
    expect(live.create('service')).not.toBe(shared)
  } finally {
    gate.resolve(undefined)
    await Promise.all([firstDisposal, live.dispose()])
  }
  expect(firstFinished).toHaveBeenCalledOnce()
  expect(factory).toHaveBeenCalledTimes(4)
})

it('waits for descendant rollback before shutting down a retained shared dependency', async () => {
  const started = Promise.withResolvers<undefined>()
  const gate = Promise.withResolvers<undefined>()
  const calls: string[] = []
  const cleanupFailure = new Error('descendant cleanup failed')
  const dependency = defineService(() => {
    onServiceDispose(() => {
      calls.push('dependency')
    })
  })
  const child = defineService(() => {
    useService(dependency)
    onServiceDispose(async () => {
      calls.push('rollback started')
      started.resolve(undefined)
      await gate.promise
      calls.push('rollback ended')
      throw cleanupFailure
    })
    throw new Error('initialization failed')
  })
  const parent = defineService(() => createService(child))
  const container = createServiceContainer({ parent, child, dependency })
  expect(() => container.use('parent')).toThrow('initialization failed')
  const result = expect(container.dispose()).rejects.toMatchObject({ errors: [cleanupFailure] })
  await started.promise
  expect(calls).toEqual(['rollback started'])
  gate.resolve(undefined)
  await result
  expect(calls).toEqual(['rollback started', 'rollback ended', 'dependency'])
})

it('rejects a callable then getter and observes its rejection without reading the getter twice', async () => {
  const rejected = new Error('already-started promise')
  const then = vi.fn((_resolve: unknown, reject: (reason: Error) => void) => reject(rejected))
  const getThen = vi
    .fn()
    .mockReturnValueOnce(then)
    .mockImplementation(() => {
      throw new Error('the getter was read twice')
    })
  const value = withGetter('then', getThen)
  const cleanup = vi.fn()
  const service = defineService((): unknown => {
    onServiceDispose(cleanup)
    return value
  })
  const container = createServiceContainer({ service })

  expect(() => container.use('service')).toThrow('must use a synchronous factory')
  expect(cleanup).toHaveBeenCalledOnce()
  await container.dispose()
  expect(getThen).toHaveBeenCalledOnce()
  expect(then).toHaveBeenCalledOnce()
})

it('preserves the identity of a synchronous result with an inert then property', async () => {
  const value = withGetter('then', () => undefined)
  const cleanup = vi.fn()
  const service = defineService(() => {
    onServiceDispose(cleanup)
    return value
  })
  const container = createServiceContainer({ service })

  expect(container.use('service')).toBe(value)
  expect(container.use('service')).toBe(value)
  await container.dispose()
  expect(cleanup).toHaveBeenCalledOnce()
})
