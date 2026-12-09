import { defineService } from '#up-nuxt/services/nitro'

export default defineService(() => {
  let count = 0
  return () => ++count
})
