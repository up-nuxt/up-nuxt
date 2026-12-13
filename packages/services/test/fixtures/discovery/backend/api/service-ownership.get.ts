import { useDatabaseService } from '#up-nuxt/services/nitro'
export default defineEventHandler(() => {
  let denied = false
  try {
    createWorkerService('handler')
  } catch (error) {
    denied = error instanceof Error && error.message.includes('active service factory owner')
  }
  const { left, right, shared } = useProcessingService()
  return {
    denied,
    left: [left.name, left.run(), left.run()],
    right: [right.name, right.run()],
    shared:
      left.database === right.database &&
      shared === left.database &&
      shared === useDatabaseService(),
    cleanupFails: useClosingService(),
  }
})
