import { addImportsDir, defineUpNuxtModule } from '@up-nuxt/kit'

export default defineUpNuxtModule({
  name: 'consumer',
  setup(_options, _nuxt, up) {
    up.onReady(async (capabilities) => {
      await Promise.resolve()
      const sources = capabilities.require('features:sources')
      addImportsDir(sources.map((source) => source.directory))
    })
  },
})
