import { record } from '../utils/fixture-state'

export default defineService(() => {
  onServiceDispose(() => {
    try {
      useDatabaseService()
    } catch (error) {
      if (error instanceof Error && error.message.includes('disposing or disposed'))
        record('shutdown:blocked')
    }
    throw new Error('SECRET_FIXTURE_SHUTDOWN')
  })
  return true
})
