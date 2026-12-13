import { defineNitroPlugin } from 'nitropack/runtime'
import { useCounterService } from '#up-nuxt/services/nitro'

export default defineNitroPlugin(() => {
  if (useCounterService() !== 1)
    throw new Error('Layer service was not available at Nitro startup.')
  console.info('SERVICE_FIXTURE:layer-plugin:1')
})
