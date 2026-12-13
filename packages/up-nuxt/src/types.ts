import type { ModuleKey, ModuleOptionsByKey } from './modules/index.js'
import type { presets } from './presets/index.js'

export type ModuleOptions = {
  /** Enable all three original modules by default, or select each one with minimal. */
  preset?: keyof typeof presets
} & {
  [K in ModuleKey]?: boolean | ModuleOptionsByKey[K]
}
