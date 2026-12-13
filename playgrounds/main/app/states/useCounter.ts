export const useCounter = defineState(() => {
  const count = ref(0)
  return { count, increment: () => count.value++ }
})
