import { describe, expect, it } from 'vitest'
import { resolveModules } from '../../src/core/resolve.js'
import { conflicts } from '../../src/core/validate.js'
import type { ModuleOptions } from '../../src/module.js'

describe('module selection', () => {
  it('only enables explicitly configured keys in minimal', () => {
    const features = { pages: { enabled: true } }
    expect(resolveModules({ preset: 'minimal', features, services: {} })).toEqual(
      new Map<string, object>([
        ['features', features],
        ['services', {}],
      ]),
    )
  })

  it('resolves each app independently', () => {
    const first = resolveModules({ states: false, features: undefined })
    expect([...first.keys()]).toEqual(['features', 'services'])
    expect([...resolveModules().keys()]).toEqual(['features', 'states', 'services'])
  })

  it.each([
    [{ preset: 'all' }, 'up.preset'],
    [{ preset: 'constructor' }, 'up.preset'],
    [{ feature: true }, 'up.feature'],
    [{ services: [] }, 'up.services'],
    [{ states: 'false' }, 'up.states'],
  ] as const)('rejects invalid config %o', (options, field) => {
    expect(() => resolveModules(options as ModuleOptions)).toThrow(field)
  })

  it('reports only conflicting leaf values', () => {
    const config = { components: { prefix: true, autoImport: true } }
    expect(
      conflicts(config, {
        components: { prefix: false, autoImport: true },
        pages: { enabled: true },
      }),
    ).toEqual(['components.prefix'])
  })
})
