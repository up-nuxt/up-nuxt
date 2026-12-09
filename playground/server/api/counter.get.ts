export default defineEventHandler(() => ({ count: useCounterService().read() }))
