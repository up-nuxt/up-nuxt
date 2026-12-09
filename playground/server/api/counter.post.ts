export default defineEventHandler(() => ({ count: useService('counter').increment() }))
