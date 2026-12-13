export default defineService(() => {
  let count = 0
  return {
    read: () => count,
    increment: () => ++count,
  }
})
