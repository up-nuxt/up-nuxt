import { describe, expect, it, vi } from 'vitest'
import type { LazyServiceDefinition, ServiceDefinition } from '../../src/runtime/core/definition.js'
import { createServiceContainer } from '../../src/runtime/core/container.js'
import {
  createService,
  defineLazyService,
  defineService,
  onServiceDispose,
  useService,
} from '../../src/runtime/index.js'

describe('lazy services', () => {
  it('loads on first request and deduplicates loads and shared factories independently', async () => {
    const gate = Promise.withResolvers<undefined>()
    const factory = vi.fn(() => ({}))
    const implementation = defineService(factory)
    const loader = vi.fn(async () => {
      await gate.promise
      return { default: implementation }
    })
    const lazy = defineLazyService(loader)
    const first = createServiceContainer({ lazy })
    const second = createServiceContainer({ lazy })
    expect(loader).not.toHaveBeenCalled()

    const requests = [first.use('lazy'), first.use('lazy'), second.use('lazy')]
    await Promise.resolve()
    expect(loader).toHaveBeenCalledOnce()
    expect(factory).not.toHaveBeenCalled()
    gate.resolve(undefined)
    const [a, b, c] = await Promise.all(requests)
    expect(a).toBe(b)
    expect(a).not.toBe(c)
    expect(await first.use('lazy')).toBe(a)
    expect(factory).toHaveBeenCalledTimes(2)
    await Promise.all([first.dispose(), second.dispose()])
  })

  it('loads a service through a dynamic import', async () => {
    const fingerprint = defineLazyService(() => import('./fingerprint.js'))
    const container = createServiceContainer({ fingerprint })
    expect(await (await container.use('fingerprint')).generate('/track')).toBe(6)
    await container.dispose()
  })

  it('creates fresh lazy instances with forwarded parameters', async () => {
    const implementation = defineService((name: string) => ({ name }))
    const loader = vi.fn(async () => ({ default: implementation }))
    const container = createServiceContainer({ lazy: defineLazyService(loader) })
    const [a, b] = await Promise.all([container.create('lazy', 'one'), container.create('lazy', 'two')])
    expect([a, b]).toEqual([{ name: 'one' }, { name: 'two' }])
    expect(a).not.toBe(b)
    expect(loader).toHaveBeenCalledOnce()
    await container.dispose()
  })

  it('retries a rejected loader and preserves its original cause', async () => {
    const failure = new Error('module unavailable')
    const loader = vi.fn(async () => ({ default: defineService(() => 42) }))
      .mockRejectedValueOnce(failure)
    const container = createServiceContainer({ lazy: defineLazyService(loader) })
    await expect(container.use('lazy')).rejects.toMatchObject({
      message: 'Failed to load service "lazy".',
      cause: failure,
    })
    await expect(container.use('lazy')).resolves.toBe(42)
    expect(loader).toHaveBeenCalledTimes(2)
    await container.dispose()
  })

  it('rejects invalid default exports and can retry the load', async () => {
    const implementation = defineService(() => 42)
    const loader = vi.fn(async () => ({ default: implementation }))
    // Simulate modules from JavaScript or missing/malformed exports at runtime.
    loader.mockResolvedValueOnce({} as { default: typeof implementation })
    loader.mockResolvedValueOnce({ default: (() => 42) as unknown as typeof implementation })
    const container = createServiceContainer({ lazy: defineLazyService(loader) })
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(container.use('lazy')).rejects.toMatchObject({
        cause: expect.objectContaining({ message: expect.stringContaining('default export') }),
      })
    }
    await expect(container.use('lazy')).resolves.toBe(42)
    await container.dispose()
  })

  it('retries shared initialization without reloading the implementation', async () => {
    const factory = vi.fn(() => 42).mockImplementationOnce(() => { throw new Error('factory error') })
    const loader = vi.fn(async () => ({ default: defineService(factory) }))
    const container = createServiceContainer({ lazy: defineLazyService(loader) })
    const failures = await Promise.allSettled([container.use('lazy'), container.use('lazy')])
    expect(failures).toEqual([
      { status: 'rejected', reason: new Error('factory error') },
      { status: 'rejected', reason: new Error('factory error') },
    ])
    await expect(container.use('lazy')).resolves.toBe(42)
    expect(factory).toHaveBeenCalledTimes(2)
    expect(loader).toHaveBeenCalledOnce()
    await container.dispose()
  })

  it('does not await loaders or initialize either kind of instance after disposal', async () => {
    const started = Promise.withResolvers<undefined>()
    const gate = Promise.withResolvers<undefined>()
    const factory = vi.fn(() => ({}))
    const implementation = defineService(factory)
    const lazy = defineLazyService(async () => {
      started.resolve(undefined)
      await gate.promise
      return { default: implementation }
    })
    const container = createServiceContainer({ lazy })
    const requests = Promise.allSettled([container.use('lazy'), container.create('lazy')])
    await started.promise
    await container.dispose()
    for (const result of await requests) {
      expect(result).toMatchObject({
        status: 'rejected',
        reason: expect.objectContaining({ message: expect.stringContaining('disposed') }),
      })
    }
    expect(factory).not.toHaveBeenCalled()
    gate.resolve(undefined)
    const next = createServiceContainer({ lazy })
    await expect(next.use('lazy')).resolves.toEqual({})
    expect(factory).toHaveBeenCalledOnce()
    await next.dispose()
  })

  it('passes ownership across loading and runs loaded factories with fresh context', async () => {
    const calls: string[] = []
    const support = defineService(() => {
      onServiceDispose(() => { calls.push('support') })
      return 42
    })
    const implementation = defineService(() => {
      onServiceDispose(() => { calls.push('child') })
      return useService(support)
    })
    const lazy = defineLazyService(async () => {
      expect(() => onServiceDispose(() => {})).toThrow('synchronous service factory')
      return { default: implementation }
    })
    const root = defineService(() => {
      onServiceDispose(() => { calls.push('root') })
      return { child: createService(lazy) }
    })
    const container = createServiceContainer({ root, support, lazy })
    await expect(container.use('root').child).resolves.toBe(42)
    await container.dispose()
    expect(calls).toEqual(['root', 'child', 'support'])
  })

  it('keeps a failed owner from acquiring a pending independent lazy child', async () => {
    const factory = vi.fn(() => ({}))
    const lazy = defineLazyService(async () => ({ default: defineService(factory) }))
    let pending: Promise<object> | undefined
    const owner = defineService(() => {
      pending = createService(lazy)
      throw new Error('owner failed')
    })
    const container = createServiceContainer({ owner, lazy })
    expect(() => container.use('owner')).toThrow('owner failed')
    await expect(pending).rejects.toThrow('owner is disposing or disposed')
    expect(factory).not.toHaveBeenCalled()
    await container.dispose()
  })

  it('rejects an independent ownership cycle that crosses lazy loading', async () => {
    const owner: ServiceDefinition<[], { child: Promise<void> }> =
      defineService(() => ({ child: createService(lazy) }))
    const implementation = defineService(() => { createService(owner) })
    const lazy = defineLazyService(async () => ({ default: implementation }))
    const container = createServiceContainer({ owner, lazy })
    await expect(container.use('owner').child).rejects.toThrow('owner -> lazy -> owner')
    await container.dispose()
  })

  it('orders a late shared dependency after its consumer', async () => {
    const calls: string[] = []
    const implementation = defineService(() => {
      onServiceDispose(() => { calls.push('lazy') })
      return 42
    })
    const lazy = defineLazyService(async () => ({ default: implementation }))
    const consumer = defineService(() => {
      onServiceDispose(() => { calls.push('consumer') })
      return { value: useService(lazy) }
    })
    const container = createServiceContainer({ consumer, lazy })
    await expect(container.use('consumer').value).resolves.toBe(42)
    await container.dispose()
    expect(calls).toEqual(['consumer', 'lazy'])
  })

  it('rejects a deferred edge that would make dependency-ordered cleanup impossible', async () => {
    type Consumer = ServiceDefinition<[], { value: Promise<number> }>
    const consumer: Consumer = defineService(() => ({ value: useService(lazy) }))
    const implementation = defineService(() => {
      useService(consumer)
      return 1
    })
    const lazy: LazyServiceDefinition<typeof implementation> =
      defineLazyService(async () => ({ default: implementation }))
    const container = createServiceContainer({ consumer, lazy })
    await expect(container.use('consumer').value).rejects.toThrow('consumer -> lazy -> consumer')
    await container.dispose()
  })
})

it('waits for asynchronous shared rollback before retrying a lazy factory', async () => {
  const gate = Promise.withResolvers<undefined>()
  const factory = vi.fn(() => 42).mockImplementationOnce(() => {
    onServiceDispose(() => gate.promise)
    throw new Error('first failed')
  })
  const lazy = defineLazyService(async () => ({ default: defineService(factory) }))
  const container = createServiceContainer({ lazy })
  await expect(container.use('lazy')).rejects.toThrow('first failed')
  const retries = Promise.all([container.use('lazy'), container.use('lazy')])
  await new Promise<void>(resolve => setImmediate(resolve))
  expect(factory).toHaveBeenCalledOnce()
  gate.resolve(undefined)
  await expect(retries).resolves.toEqual([42, 42])
  expect(factory).toHaveBeenCalledTimes(2)
  await container.dispose()
})

it('rejects a lazy shared retry on shutdown before its previous rollback finishes', async () => {
  const cleanup = Promise.withResolvers<undefined>()
  const cleaned = vi.fn()
  const factory = vi.fn(() => ({ value: 42 })).mockImplementationOnce(() => {
    onServiceDispose(async () => {
      await cleanup.promise
      cleaned()
    })
    throw new Error('first failed')
  })
  const loader = vi.fn(async () => ({ default: defineService(factory) }))
  const lazy = defineLazyService(loader)
  const owner = defineService(() => ({ request: useService(lazy) }))
  const container = createServiceContainer({ lazy, owner })
  const other = createServiceContainer({ lazy })
  await expect(container.use('lazy')).rejects.toThrow('first failed')

  const results = Promise.allSettled([container.use('lazy'), container.use('lazy')])
  const owned = Promise.allSettled([container.use('owner').request])
  const finished = vi.fn()
  const ownedFinished = vi.fn()
  void results.then(finished)
  void owned.then(ownedFinished)
  const otherInstance = await other.use('lazy')
  await new Promise<void>(resolve => setImmediate(resolve))

  const disposal = container.dispose()
  const disposed = vi.fn()
  void disposal.then(disposed, disposed)
  try {
    await new Promise<void>(resolve => setImmediate(resolve))
    const cancelled = {
      status: 'rejected',
      reason: expect.objectContaining({ message: expect.stringContaining('disposed') }),
    }
    expect(ownedFinished).toHaveBeenCalledWith([cancelled])
    expect(finished).toHaveBeenCalledWith([cancelled, cancelled])
    expect(cleaned).not.toHaveBeenCalled()
    expect(disposed).not.toHaveBeenCalled()
    expect(await other.use('lazy')).toBe(otherInstance)
  }
  finally {
    cleanup.resolve(undefined)
    await Promise.all([results, owned, disposal, other.dispose()])
  }
  expect(factory).toHaveBeenCalledTimes(2)
  expect(loader).toHaveBeenCalledOnce()
  expect(cleaned).toHaveBeenCalledOnce()
  expect(disposed).toHaveBeenCalledOnce()
})

it('cancels a failed owner’s subscription while the shared lazy retry remains live', async () => {
  const cleanup = Promise.withResolvers<undefined>()
  const factory = vi.fn(() => 42).mockImplementationOnce(() => {
    onServiceDispose(() => cleanup.promise)
    throw new Error('first failed')
  })
  const lazy = defineLazyService(async () => ({ default: defineService(factory) }))
  const requests: Promise<number>[] = []
  const owner = defineService(() => {
    requests.push(useService(lazy))
    throw new Error('owner failed')
  })
  const container = createServiceContainer({ lazy, owner })
  await expect(container.use('lazy')).rejects.toThrow('first failed')
  const rootRequest = container.use('lazy')
  const finished = vi.fn()
  void rootRequest.then(finished, finished)

  try {
    expect(() => container.use('owner')).toThrow('owner failed')
    const outcome = vi.fn()
    void Promise.allSettled(requests).then(outcome)
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(outcome).toHaveBeenCalledWith([{
      status: 'rejected',
      reason: expect.objectContaining({ message: expect.stringContaining('owner is disposing or disposed') }),
    }])
    expect(finished).not.toHaveBeenCalled()
    expect(factory).toHaveBeenCalledOnce()
    cleanup.resolve(undefined)
    await expect(rootRequest).resolves.toBe(42)
    expect(factory).toHaveBeenCalledTimes(2)
  }
  finally {
    cleanup.resolve(undefined)
    await container.dispose()
  }
})
