import type { NitroConfig } from 'nitropack/types'

const mode = process.env.SERVICES_FIXTURE_MODE
const explicitOnly = mode === 'disabled-runtime'
const prerender = {
  prerender: { routes: ['/api/service-state', '/other'] },
  // Keep the separately built Nuxt renderer and its virtual imports inside prerender's bundle.
  externals: {
    inline: [(id) => id.includes('/node_modules/.cache/nuxt/') && id.includes('/dist/server/')],
  },
} satisfies NitroConfig

export default defineNuxtConfig({
  srcDir: explicitOnly ? 'explicit-ui' : 'ui',
  serverDir: explicitOnly ? 'explicit-server' : 'backend',
  extends: explicitOnly ? [] : ['./layers/catalog'],
  compatibilityDate: '2026-12-08',
  devtools: { enabled: false },
  modules: [
    '@up-nuxt/services',
    function registerFixtureImport(_options, nuxt) {
      if (mode === 'third-party') {
        nuxt.hook('imports:extend', (imports) => {
          imports.push({
            name: 'foreignExport',
            as: 'useDatabaseService',
            from: 'fixture-third-party',
          })
        })
      }
      if (mode === 'nitro-priority-collision') {
        nuxt.hook('nitro:config', (config) => {
          if (config.imports) {
            config.imports.imports?.push({
              name: 'foreignExport',
              as: 'useDatabaseService',
              from: 'fixture-third-party',
              priority: -100,
            })
          }
        })
      }
      if (mode === 'explicit-service-types') {
        const isResolution = (name: string) => /^(?:use|create).*Service$/.test(name)
        nuxt.hook('imports:extend', (imports) => {
          for (const entry of imports) {
            if (entry.from.endsWith('/services/app-accessors.mjs') && isResolution(entry.name))
              entry.dtsDisabled = true
          }
        })
        nuxt.hook('nitro:config', (config) => {
          if (!config.imports) return
          for (const entry of config.imports.imports ?? []) {
            if (
              entry?.from === '#up-nuxt/services/nitro' &&
              typeof entry.name === 'string' &&
              isResolution(entry.name)
            )
              entry.dtsDisabled = true
          }
        })
      }
    },
  ],
  ...(mode === 'disabled' || explicitOnly
    ? { imports: { autoImport: false }, nitro: { imports: false } }
    : {}),
  ...(mode === 'prerender' ? { nitro: prerender } : {}),
})
