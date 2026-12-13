import { registry, type ModuleKey } from '../modules/index.js'
import { presets } from '../presets/index.js'
import type { ModuleOptions } from '../types.js'
import { isOptions } from './validate.js'

export function resolveModules(options: ModuleOptions = {}) {
  const { preset = 'default' } = options
  if (!Object.hasOwn(presets, preset)) {
    throw new TypeError('[up-nuxt] Unknown up.preset. Expected default or minimal.')
  }
  for (const key of Object.keys(options)) {
    if (key !== 'preset' && !Object.hasOwn(registry, key)) {
      throw new TypeError(`[up-nuxt] Unknown option up.${key}.`)
    }
  }

  const enabled = new Set<ModuleKey>(presets[preset])
  const active = new Map<ModuleKey, Record<string, unknown>>()
  for (const key of Object.keys(registry) as ModuleKey[]) {
    const value = options[key] ?? enabled.has(key)
    if (value === false) continue
    if (value !== true && !isOptions(value)) {
      throw new TypeError(`[up-nuxt] Expected a boolean or options object for up.${key}.`)
    }
    active.set(key, value === true ? {} : { ...value })
  }

  for (const key of active.keys()) {
    for (const required of registry[key].dependencies ?? []) {
      if (!active.has(required)) {
        throw new Error(`[up-nuxt] up.${key} requires up.${required}. Enable it in nuxt.config.ts.`)
      }
    }
  }
  return active
}
