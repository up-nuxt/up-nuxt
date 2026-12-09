import { defineEventHandler } from 'h3'
import { useCountService, useService } from '#up-nuxt/services/nitro'

export default defineEventHandler(() => {
  const count = useCountService()
  return { count: count(), same: count === useService('count') }
})
