const mode = process.env.SERVICES_FIXTURE_MODE
const explicitOnly = mode === 'disabled-runtime'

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
          imports.push({ name: 'foreignExport', as: 'useDatabaseService', from: 'fixture-third-party' })
        })
      }
      if (mode === 'nitro-priority-collision') {
        nuxt.hook('nitro:config', (config) => {
          if (config.imports) {
            config.imports.imports?.push({
              name: 'foreignExport', as: 'useDatabaseService', from: 'fixture-third-party', priority: -100,
            })
          }
        })
      }
    },
  ],
  ...(mode === 'disabled' || explicitOnly ? { imports: { autoImport: false }, nitro: { imports: false } } : {}),
  ...(mode === 'prerender' ? { nitro: { prerender: { routes: ['/api/service-state'] } } } : {}),
})
