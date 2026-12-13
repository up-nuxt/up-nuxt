import type { ModuleOptions } from 'up-nuxt'

const options: ModuleOptions = {
  preset: 'minimal',
  features: { components: { prefix: false }, pages: { enabled: true } },
  services: {},
  states: false,
}

// @ts-expect-error Features accepts boolean prefix values only.
options.features = { components: { prefix: 'yes' } }
// @ts-expect-error Services has no configurable fields yet.
options.services = { unsupported: true }
// @ts-expect-error New presets must be registered explicitly.
options.preset = 'all'
