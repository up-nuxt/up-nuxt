import { initialized, record } from '../utils/fixture-state'

export default defineService(() => {
  initialized.database++
  record('database:initialized')
  onServiceDispose(() => {
    record('database:cleanup')
  })
  let count = 0
  return {
    label: 'NITRO_ONLY_SENTINEL' as const,
    increment: () => ++count,
    count: () => count,
  }
})
