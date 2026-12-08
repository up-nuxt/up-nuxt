import { registry } from '#up-nuxt/services/nitro'

export default defineNitroPlugin(() => {
  console.info('[discovery fixture] Nitro registry', registry)
})
