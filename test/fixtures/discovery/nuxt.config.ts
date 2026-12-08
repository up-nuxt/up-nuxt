const mode = process.env.SERVICES_FIXTURE_MODE

export default defineNuxtConfig({
  srcDir: 'ui',
  serverDir: 'backend',
  extends: ['./layers/catalog'],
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
    },
  ],
  ...(mode === 'disabled' ? { imports: { autoImport: false }, nitro: { imports: false } } : {}),
})
