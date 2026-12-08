import type { NuxtModule } from '@nuxt/schema'
import { defineNuxtModule } from '@nuxt/kit'

type Options = Record<string, never>

const module: NuxtModule<Options> = defineNuxtModule<Options>({
  meta: {
    name: '@up-nuxt/services',
    compatibility: { nuxt: '^4.7.1' },
  },
  setup() {},
})

export default module
