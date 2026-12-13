import type { ModuleKey } from '../modules/index.js'

// Keep newly registered modules opt-in until a deliberate preset change.
export const presets = {
  default: ['features', 'states', 'services'],
  minimal: [],
} satisfies Record<string, ModuleKey[]>
