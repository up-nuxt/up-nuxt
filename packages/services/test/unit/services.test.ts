import { describe, expect, it, vi } from 'vitest'
import type { ServiceDefinition } from '../../src/runtime/core/definition.js'
import { createServiceContainer } from '../../src/runtime/core/container.js'
import {
  createService,
  defineService,
  onServiceDispose,
  useService,
} from '../../src/runtime/index.js'
import fingerprint, { getInitializations } from './fingerprint.js'

describe('regular services', () => {
  it('initializes a statically imported definition only when requested and leaves async methods intact', async () => {
    const container = createServiceContainer({ fingerprint })
    expect(getInitializations()).toBe(0)

    const shared = container.use('fingerprint')
    expect(container.use('fingerprint')).toBe(shared)
    expect(getInitializations()).toBe(1)
    expect(container.create('fingerprint')).not.toBe(shared)
    expect(getInitializations()).toBe(2)
    await expect(shared.generate('/audio')).resolves.toBe(6)
    await container.dispose()
  })

  it('initializes on demand and preserves identity within each container', async () => {
    const factory = vi.fn(() => ({ sessions: new Set<string>() }))
    const definition = defineService(factory)
    const first = createServiceContainer({ service: definition })
    const second = createServiceContainer({ service: definition })
    expect(factory).not.toHaveBeenCalled()

    const value = first.use('service')
    expect(value).toBe(factory.mock.results[0]?.value)
    expect(first.use('service')).toBe(value)
    value.sessions.add('first')
    expect(second.use('service').sessions.size).toBe(0)
    expect(factory).toHaveBeenCalledTimes(2)
    await Promise.all([first.dispose(), second.dispose()])
  })

  it('caches undefined and preserves other values without wrapping', async () => {
    const symbol = Symbol('value')
    const empty = vi.fn(() => undefined)
    const container = createServiceContainer({
      empty: defineService(empty),
      zero: defineService(() => 0),
      nil: defineService(() => null),
      symbol: defineService(() => symbol),
    })

    expect(container.use('empty')).toBeUndefined()
    expect(container.use('empty')).toBeUndefined()
    expect(empty).toHaveBeenCalledTimes(1)
    expect(container.use('zero')).toBe(0)
    expect(container.use('nil')).toBeNull()
    expect(container.use('symbol')).toBe(symbol)
    await container.dispose()
  })

  it('forwards optional and rest arguments and keeps independent state separate', async () => {
    const player = defineService((source: string, volume = 1, ...tags: string[]) => ({
      source,
      volume,
      tags,
      position: 0,
    }))
    const container = createServiceContainer({ player })
    const first = container.create('player', 'track', 2, 'intro', 'loop')
    const second = container.create('player', 'track')
    first.position = 10

    expect(first).toEqual({ source: 'track', volume: 2, tags: ['intro', 'loop'], position: 10 })
    expect(second).toEqual({ source: 'track', volume: 1, tags: [], position: 0 })
    await container.dispose()
  })

  it('keeps independently created instances out of the shared cache', async () => {
    const factory = vi.fn(() => ({}))
    const container = createServiceContainer({ service: defineService(factory) })
    expect(container.create('service')).not.toBe(container.use('service'))
    expect(container.create('service')).not.toBe(container.use('service'))
    expect(factory).toHaveBeenCalledTimes(3)
    await container.dispose()
  })

  it('rejects a promise-returning factory even when static checks are bypassed', async () => {
    const cleanup = vi.fn()
    const factory = (): unknown => {
      onServiceDispose(cleanup)
      return Promise.reject(new Error('unsupported asynchronous work'))
    }
    const container = createServiceContainer({ async: defineService(factory) })
    expect(() => container.use('async')).toThrow('synchronous factory')
    await container.dispose()
    expect(cleanup).toHaveBeenCalledOnce()
  })

  it('retries a failed shared factory', async () => {
    const factory = vi
      .fn(() => ({ ready: true }))
      .mockImplementationOnce(() => {
        throw new Error('try again')
      })
    const container = createServiceContainer({ service: defineService(factory) })

    expect(() => container.use('service')).toThrow('try again')
    expect(container.use('service')).toEqual({ ready: true })
    expect(container.use('service')).toEqual({ ready: true })
    expect(factory).toHaveBeenCalledTimes(2)
    await container.dispose()
  })
})

describe('factory context', () => {
  it('restores context after nested success and nested failure', async () => {
    const calls: string[] = []
    const broken = defineService(() => {
      onServiceDispose(() => {
        calls.push('broken')
      })
      throw new Error('broken')
    })
    const leaf = defineService(() => {
      onServiceDispose(() => {
        calls.push('leaf')
      })
      return 42
    })
    const middle = defineService(() => {
      const value = useService(leaf)
      expect(() => createService(broken)).toThrow('broken')
      onServiceDispose(() => {
        calls.push('middle')
      })
      return value
    })
    const root = defineService(() => {
      const value = createService(middle)
      onServiceDispose(() => {
        calls.push('root')
      })
      return value
    })
    const container = createServiceContainer({ root, middle, leaf, broken })
    expect(container.use('root')).toBe(42)
    expect(() => onServiceDispose(() => {})).toThrow('synchronous service factory')
    await container.dispose()
    expect(calls).toEqual(['broken', 'root', 'middle', 'leaf'])
  })

  it('rejects operations without a valid context or registered definition', async () => {
    const missing = defineService(() => 1)
    const request = defineService(() => useService(missing))
    expect(() => createService(missing)).toThrow('synchronous service factory')
    expect(() => useService(missing)).toThrow('synchronous service factory')
    const container = createServiceContainer({ request })
    expect(() => container.use('request')).toThrow('missing from this container')
    await container.dispose()
  })

  it('rejects cross-container resolution and restores the original context', async () => {
    const shared = defineService(() => ({}))
    const foreign = createServiceContainer({ shared })
    const root = defineService(() => {
      expect(() => foreign.use('shared')).toThrow('another container')
      return useService(shared)
    })
    const local = createServiceContainer({ shared, root })
    expect(local.use('root')).toBe(local.use('shared'))
    expect(local.use('root')).not.toBe(foreign.use('shared'))
    await Promise.all([local.dispose(), foreign.dispose()])
  })

  it('reports the direct initialization cycle and clears the context', async () => {
    const recursive: ServiceDefinition<[], void> = defineService(() => {
      useService(recursive)
    })
    const container = createServiceContainer({ recursive })
    expect(() => container.use('recursive')).toThrow('recursive -> recursive')
    expect(() => useService(recursive)).toThrow('synchronous service factory')
    await container.dispose()
  })

  it('reports the indirect initialization chain', async () => {
    const first: ServiceDefinition<[], void> = defineService(() => {
      useService(second)
    })
    const second: ServiceDefinition<[], void> = defineService(() => {
      createService(third)
    })
    const third = defineService(() => {
      useService(first)
    })
    const container = createServiceContainer({ first, second, third })
    expect(() => container.use('first')).toThrow('first -> second -> third -> first')
    await container.dispose()
  })

  it('permits deferred runtime relationships without capturing factory context', async () => {
    const first = defineService(() => ({ getSecond: () => container.use('second') }))
    const second = defineService(() => ({ getFirst: () => container.use('first') }))
    const container = createServiceContainer({ first, second })
    expect(container.use('first').getSecond().getFirst()).toBe(container.use('first'))
    await container.dispose()
  })
})
