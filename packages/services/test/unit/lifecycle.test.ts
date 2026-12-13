import { describe, expect, it, vi } from 'vitest'
import { createServiceContainer } from '../../src/runtime/core/container.js'
import {
  createService,
  defineService,
  onServiceDispose,
  useService,
} from '../../src/runtime/index.js'

describe('service lifecycle', () => {
  it('awaits asynchronous callbacks in reverse registration order', async () => {
    const calls: string[] = []
    const gate = Promise.withResolvers<undefined>()
    const started = Promise.withResolvers<undefined>()
    const service = defineService(() => {
      onServiceDispose(() => {
        calls.push('first')
      })
      onServiceDispose(async () => {
        calls.push('start')
        started.resolve(undefined)
        await gate.promise
        calls.push('finish')
      })
    })
    const container = createServiceContainer({ service })
    container.use('service')
    const disposal = container.dispose()
    await started.promise
    expect(calls).toEqual(['start'])
    gate.resolve(undefined)
    await disposal
    expect(calls).toEqual(['start', 'finish', 'first'])
  })

  it('cleans up consumers, owned children, and shared dependencies in dependency order', async () => {
    const calls: string[] = []
    const dependency = defineService(() => {
      onServiceDispose(() => {
        calls.push('dependency')
      })
      return {}
    })
    const child = defineService((name: string) => {
      const shared = useService(dependency)
      onServiceDispose(() => {
        calls.push(name)
      })
      return { shared }
    })
    const parent = defineService(() => {
      onServiceDispose(() => {
        calls.push('parent')
      })
      return createService(child, 'child')
    })
    const container = createServiceContainer({ parent, child, dependency })
    const shared = container.use('dependency')
    expect(container.use('parent').shared).toBe(shared)
    expect(container.create('child', 'independent').shared).toBe(shared)
    await container.dispose()
    expect(calls).toEqual(['independent', 'parent', 'child', 'dependency'])
  })

  it('continues past both synchronous and asynchronous cleanup errors', async () => {
    const sync = new Error('sync failure')
    const async = new Error('async failure')
    const cleanup = vi.fn()
    const service = defineService(() => {
      onServiceDispose(cleanup)
      onServiceDispose(() => {
        throw sync
      })
      onServiceDispose(async () => {
        throw async
      })
    })
    const container = createServiceContainer({ service })
    container.use('service')
    await expect(container.dispose()).rejects.toMatchObject({
      name: 'AggregateError',
      errors: [async, sync],
    })
    expect(cleanup).toHaveBeenCalledOnce()
  })

  it('rolls back failed factories and their owned descendants while retaining shared dependencies', async () => {
    const calls: string[] = []
    const failure = new Error('init failed')
    const cleanupFailure = new Error('rollback failed')
    const dependency = defineService(() => {
      onServiceDispose(() => {
        calls.push('shared')
      })
      return {}
    })
    const child = defineService(() => {
      useService(dependency)
      onServiceDispose(() => {
        calls.push('child')
      })
    })
    const parent = defineService(() => {
      createService(child)
      onServiceDispose(async () => {
        calls.push('parent')
        throw cleanupFailure
      })
      throw failure
    })
    const container = createServiceContainer({ parent, child, dependency })
    const original = container.use('dependency')
    expect(() => container.use('parent')).toThrow(failure)
    expect(container.use('dependency')).toBe(original)
    await expect(container.dispose()).rejects.toMatchObject({ errors: [cleanupFailure] })
    expect(calls).toEqual(['parent', 'child', 'shared'])
  })

  it('reuses a successful shared dependency created during a failed factory', async () => {
    const factory = vi.fn(() => ({}))
    const shared = defineService(factory)
    const parent = defineService(() => {
      useService(shared)
      throw new Error('init')
    })
    const container = createServiceContainer({ parent, shared })
    expect(() => container.use('parent')).toThrow('init')
    expect(container.use('shared')).toBe(factory.mock.results[0]?.value)
    expect(factory).toHaveBeenCalledOnce()
    await container.dispose()
  })

  it('shares one disposal across repeated and concurrent calls', async () => {
    const cleanup = vi.fn()
    const service = defineService(() => {
      onServiceDispose(cleanup)
    })
    const container = createServiceContainer({ service })
    container.use('service')
    const first = container.dispose()
    expect(container.dispose()).toBe(first)
    await first
    expect(container.dispose()).toBe(first)
    expect(cleanup).toHaveBeenCalledOnce()
  })

  it('rejects new work immediately once disposal starts', async () => {
    const factory = vi.fn(() => ({}))
    const container = createServiceContainer({ service: defineService(factory) })
    const disposal = container.dispose()
    expect(() => container.use('service')).toThrow('disposing or disposed')
    expect(() => container.create('service')).toThrow('disposing or disposed')
    await disposal
    expect(() => container.use('service')).toThrow('disposing or disposed')
    expect(factory).not.toHaveBeenCalled()
  })

  it('rolls back a factory if it starts disposing the container reentrantly', async () => {
    const cleanup = vi.fn()
    const service = defineService(() => {
      onServiceDispose(cleanup)
      void container.dispose()
      return {}
    })
    const container = createServiceContainer({ service })
    expect(() => container.use('service')).toThrow('disposing or disposed')
    await container.dispose()
    expect(cleanup).toHaveBeenCalledOnce()
  })

  it('rejects synchronous reentry from cleanup and continues draining resources', async () => {
    const cleanup = vi.fn()
    const service = defineService(() => {
      onServiceDispose(cleanup)
      onServiceDispose(() => container.dispose())
    })
    const container = createServiceContainer({ service })
    container.use('service')
    await expect(container.dispose()).rejects.toMatchObject({
      errors: [
        expect.objectContaining({ message: 'A service cleanup cannot dispose its own container.' }),
      ],
    })
    expect(cleanup).toHaveBeenCalledOnce()
  })
})

describe('retry after rollback', () => {
  it('releases synchronous resources before the caller can retry', async () => {
    let locked = false
    let first = true
    const shared = defineService(() => {
      if (locked) throw new Error('resource is locked')
      locked = true
      onServiceDispose(() => {
        locked = false
      })
      if (first) {
        first = false
        throw new Error('first failed')
      }
      return 42
    })
    const container = createServiceContainer({ shared })
    expect(() => container.use('shared')).toThrow('first failed')
    expect(container.use('shared')).toBe(42)
    await container.dispose()
    expect(locked).toBe(false)
  })

  it('prevents a synchronous shared retry while an asynchronous rollback is in progress', async () => {
    const gate = Promise.withResolvers<undefined>()
    let attempts = 0
    const shared = defineService(() => {
      if (++attempts === 1) {
        onServiceDispose(() => gate.promise)
        throw new Error('first failed')
      }
      return 42
    })
    const container = createServiceContainer({ shared })
    expect(() => container.use('shared')).toThrow('first failed')
    expect(() => container.use('shared')).toThrow('still rolling back')
    expect(attempts).toBe(1)
    gate.resolve(undefined)
    await vi.waitFor(() => expect(container.use('shared')).toBe(42))
    await container.dispose()
  })
})

it('drains a deep chain of shared instances in dependency order', async () => {
  const count = 10_000
  const cleaned: number[] = []
  const definitions = Array.from({ length: count }, (_, index) =>
    defineService(() => {
      onServiceDispose(() => {
        cleaned.push(index)
      })
      const next = definitions[index + 1]
      if (next) useService(next)
    }),
  )
  const registry = Object.fromEntries(
    definitions.map((definition, index) => [String(index), definition]),
  )
  const container = createServiceContainer(registry)
  for (let index = count - 1; index >= 0; index--) container.use(String(index))
  await container.dispose()
  expect(cleaned).toEqual(definitions.map((_, index) => index))
})

it('shares an asynchronous rollback barrier across aliases and clears it after cleanup', async () => {
  const gate = Promise.withResolvers<undefined>()
  const failure = new Error('initialization failed')
  const factory = vi
    .fn(() => ({}))
    .mockImplementationOnce(() => {
      onServiceDispose(() => gate.promise)
      throw failure
    })
  const service = defineService(factory)
  const container = createServiceContainer({ first: service, alias: service })

  let original: unknown
  try {
    try {
      container.use('first')
    } catch (error) {
      original = error
    }
    expect(original).toBe(failure)
    expect(() => container.use('alias')).toThrow('still rolling back')
    expect(factory).toHaveBeenCalledOnce()
  } finally {
    gate.resolve(undefined)
  }

  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(container.use('alias')).toBe(container.use('first'))
  expect(factory).toHaveBeenCalledTimes(2)
  await container.dispose()
})
