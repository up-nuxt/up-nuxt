import { expect, it, vi } from 'vitest'
import type { ServiceDefinition } from '../../src/runtime/core/definition.js'
import { createServiceContainer } from '../../src/runtime/core/container.js'
import { createService, defineLazyService, defineService, onServiceDispose, useService } from '../../src/runtime/index.js'

function withGetter<Key extends PropertyKey, Value>(key: Key, get: () => Value): Readonly<Record<Key, Value>> {
  return Object.defineProperty({}, key, { configurable: true, enumerable: true, get }) as Readonly<Record<Key, Value>>
}

it('rejects a lazy ownership edge that closes a cycle through a shared dependency', async () => {
  const calls: string[] = []
  const parent: ServiceDefinition<[], { child: Promise<void> }> = defineService(() => {
    onServiceDispose(() => { calls.push('parent') })
    return { child: createService(child) }
  })
  const intermediate = defineService(() => {
    useService(parent)
    onServiceDispose(() => { calls.push('intermediate') })
  })
  const child = defineLazyService(async () => ({
    default: defineService(() => {
      onServiceDispose(() => { calls.push('child') })
      useService(intermediate)
    }),
  }))
  const container = createServiceContainer({ parent, child, intermediate })

  await expect(container.use('parent').child).rejects.toThrow('parent -> child -> intermediate -> parent')
  expect(calls).toEqual(['child'])
  await container.dispose()
  expect(calls).toEqual(['child', 'intermediate', 'parent'])
})

it('allows an independent factory to read its own already-initialized shared definition', async () => {
  const reused = { value: 42 }
  const definition: ServiceDefinition<[reusing?: boolean], typeof reused> =
    defineService((reusing = false) => reusing ? useService(definition) : reused)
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
    }
    catch (error) {
      expect(error).toBe(original)
    }
    await started.promise
    expect(() => container.use('root')).toThrow('still rolling back')
    expect(attempts).toBe(1)
  }
  finally {
    gate.resolve(undefined)
  }
  await new Promise<void>(resolve => setImmediate(resolve))
  expect(container.use('root')).toBe(42)
  await container.dispose()
})

it('settles a failed owner’s lazy requests while the shared implementation is still loading', async () => {
  const gate = Promise.withResolvers<undefined>()
  const factory = vi.fn(() => 42)
  const implementation = defineService(factory)
  const lazy = defineLazyService(async () => {
    await gate.promise
    return { default: implementation }
  })
  const requests: Promise<number>[] = []
  const owner = defineService(() => {
    requests.push(createService(lazy), useService(lazy))
    throw new Error('owner failed')
  })
  const container = createServiceContainer({ owner, lazy })
  const foreign = createServiceContainer({ lazy })
  let rejectedBeforeLoad = false
  try {
    expect(() => container.use('owner')).toThrow('owner failed')
    const foreignRequest = foreign.use('lazy')
    void foreignRequest.catch(() => {})
    const failures = Promise.allSettled(requests)
    void failures.then(() => { rejectedBeforeLoad = true })
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(rejectedBeforeLoad).toBe(true)
    for (const result of await failures) {
      expect(result).toMatchObject({
        status: 'rejected',
        reason: expect.objectContaining({ message: expect.stringContaining('owner is disposing or disposed') }),
      })
    }
    expect(factory).not.toHaveBeenCalled()
    gate.resolve(undefined)
    await expect(foreignRequest).resolves.toBe(42)
  }
  finally {
    gate.resolve(undefined)
    await Promise.all([container.dispose(), foreign.dispose()])
  }
})

it('observes abandoned factory-scoped lazy rejections after initialization fails', async () => {
  const gate = Promise.withResolvers<undefined>()
  const lazy = defineLazyService(async () => {
    await gate.promise
    throw new Error('late loader failure')
  })
  const owner = defineService(() => {
    void createService(lazy)
    void useService(lazy)
    throw new Error('owner failed')
  })
  const container = createServiceContainer({ owner, lazy })
  expect(() => container.use('owner')).toThrow('owner failed')
  gate.resolve(undefined)
  await container.dispose()
  // Vitest reports any unhandled rejections at the end of this event-loop turn.
  await new Promise<void>(resolve => setImmediate(resolve))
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
    errors: [expect.objectContaining({ message: expect.stringContaining('synchronous service factory') })],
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
  const service = defineService(() => withGetter('then', () => {
    inspected()
    expect(() => container.use('service')).toThrow('validating a factory result')
    return undefined
  }))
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
      }
      catch (error) {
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
    onServiceDispose(() => { calls.push('dependency') })
  })
  const child = defineService(() => {
    useService(dependency)
    onServiceDispose(() => { calls.push('child') })
  })
  const grandchildOwner = defineService(() => {
    createService(child)
    onServiceDispose(() => { calls.push('child-owner') })
  })
  const left = defineService(() => {
    useService(dependency)
    createService(grandchildOwner)
    onServiceDispose(() => { calls.push('left') })
  })
  const right = defineService(() => {
    useService(dependency)
    onServiceDispose(() => { calls.push('right') })
  })
  const top = defineService(() => {
    useService(left)
    useService(right)
    onServiceDispose(() => { calls.push('top') })
  })
  const disconnected = defineService(() => {
    onServiceDispose(() => { calls.push('disconnected') })
  })
  const container = createServiceContainer({ top, left, right, dependency, child, grandchildOwner, disconnected })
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
  expect(calls.toSorted()).toEqual(['child', 'child-owner', 'dependency', 'disconnected', 'left', 'right', 'top'])
  for (const [before, after] of orderedEdges) {
    expect(calls.indexOf(before)).toBeLessThan(calls.indexOf(after))
  }
})

it('prevents publication when a loaded factory queues shutdown before its shared commit', async () => {
  const factoryStarted = Promise.withResolvers<undefined>()
  const cleanup = vi.fn()
  let shuttingDown: Promise<void> | undefined
  const implementation = defineService(() => {
    onServiceDispose(cleanup)
    queueMicrotask(() => {
      shuttingDown = container.dispose()
      factoryStarted.resolve(undefined)
    })
    return {}
  })
  const lazy = defineLazyService(async () => ({ default: implementation }))
  const container = createServiceContainer({ lazy, alias: lazy })
  const resolutions = Promise.allSettled([container.use('lazy'), container.use('alias')])
  await factoryStarted.promise
  for (const result of await resolutions) {
    expect(result).toMatchObject({
      status: 'rejected',
      reason: expect.objectContaining({ message: expect.stringContaining('disposed') }),
    })
  }
  await shuttingDown
  expect(cleanup).toHaveBeenCalledOnce()
  expect(() => container.use('alias')).toThrow('disposed')
})

it('isolates overlapping shutdowns from the shared loading operation', async () => {
  const gate = Promise.withResolvers<undefined>()
  const failure = new Error('synchronous loader failure')
  const factory = vi.fn(() => ({}))
  const implementation = defineService(factory)
  const loader = vi.fn(async () => {
    await gate.promise
    return { default: implementation }
  }).mockImplementationOnce(() => { throw failure })
  const lazy = defineLazyService(loader)
  const first = createServiceContainer({ lazy })
  const second = createServiceContainer({ lazy })
  const live = createServiceContainer({ lazy })
  await expect(first.use('lazy')).rejects.toHaveProperty('cause', failure)
  const aborted = Promise.allSettled([first.use('lazy'), second.create('lazy')])
  const requested = Promise.all([live.use('lazy'), live.create('lazy')])
  await Promise.all([first.dispose(), second.dispose()])
  expect((await aborted).map(result => result.status)).toEqual(['rejected', 'rejected'])
  expect(factory).not.toHaveBeenCalled()
  gate.resolve(undefined)
  const [shared, independent] = await requested
  expect(shared).not.toBe(independent)
  expect(factory).toHaveBeenCalledTimes(2)
  expect(loader).toHaveBeenCalledTimes(2)
  await live.dispose()
})

it('waits for descendant rollback before shutting down a retained shared dependency', async () => {
  const started = Promise.withResolvers<undefined>()
  const gate = Promise.withResolvers<undefined>()
  const calls: string[] = []
  const cleanupFailure = new Error('descendant cleanup failed')
  const dependency = defineService(() => {
    onServiceDispose(() => { calls.push('dependency') })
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

it('validates and caches the same default export from a lazy module', async () => {
  const definition = defineService(() => 42)
  let reads = 0
  const lazy = defineLazyService(async () => withGetter('default', () => {
    if (++reads !== 1) throw new Error('module default was read twice')
    return definition
  }))
  const container = createServiceContainer({ lazy })
  await expect(container.use('lazy')).resolves.toBe(42)
  await expect(container.create('lazy')).resolves.toBe(42)
  expect(reads).toBe(1)
  await container.dispose()
})

it('rejects a stateful then getter on a lazy result before Promise delivery', async () => {
  const substitute = vi.fn((resolve: (replacement: string) => void) => resolve('substituted'))
  const value = withGetter('then', vi.fn()
    .mockReturnValueOnce(undefined)
    .mockReturnValue(substitute))
  const implementation = defineService((): unknown => value)
  const lazy = defineLazyService(async () => ({ default: implementation }))
  const container = createServiceContainer({ lazy })
  try {
    await expect(container.use('lazy')).rejects.toThrow(/lazy service "lazy".*then/i)
    expect(substitute).not.toHaveBeenCalled()
  }
  finally {
    await container.dispose()
  }
})

it('preserves ordinary results with an inert then property and rolls back a lazy factory that returns one', async () => {
  const value = withGetter('then', () => undefined)
  const cleanup = vi.fn()
  const implementation = defineService(() => {
    onServiceDispose(cleanup)
    return value
  })
  const lazy = defineLazyService(async () => ({ default: implementation }))
  const container = createServiceContainer({ regular: implementation, lazy })

  expect(container.use('regular')).toBe(value)
  await expect(container.use('lazy')).rejects.toThrow(/lazy service "lazy".*then/i)
  expect(cleanup).toHaveBeenCalledOnce()
  await container.dispose()
  expect(cleanup).toHaveBeenCalledTimes(2)
})

it.each(['use', 'create'] as const)('rejects a then property added before lazy %s delivery', async (operation) => {
  const value = { original: true }
  const substitute = vi.fn((resolve: (replacement: string) => void) => resolve('substituted'))
  const implementation = defineService(() => {
    queueMicrotask(() => { Object.assign(value, withGetter('then', () => substitute)) })
    return value
  })
  const lazy = defineLazyService(async () => ({ default: implementation }))
  const container = createServiceContainer({ lazy })

  const request = operation === 'use' ? container.use('lazy') : container.create('lazy')
  await expect(request).rejects.toThrow(/lazy service "lazy".*then/i)
  expect(substitute).not.toHaveBeenCalled()
  await container.dispose()
})

it('checks a cached lazy value again on each delivery', async () => {
  const value = { original: true }
  const substitute = vi.fn()
  const factory = vi.fn(() => value)
  const lazy = defineLazyService(async () => ({ default: defineService(factory) }))
  const container = createServiceContainer({ lazy })

  await expect(container.use('lazy')).resolves.toBe(value)
  Object.assign(value, withGetter('then', () => substitute))
  await expect(container.use('lazy')).rejects.toThrow(/lazy service "lazy".*then/i)
  expect(factory).toHaveBeenCalledOnce()
  expect(substitute).not.toHaveBeenCalled()
  await container.dispose()
})
