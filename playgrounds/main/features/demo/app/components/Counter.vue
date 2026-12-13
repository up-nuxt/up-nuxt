<script setup lang="ts">
const { count, increment } = useCounter()
const label = useLabelService()
</script>

<template>
  <button
    type="button"
    @click="increment"
  >
    {{ label.format(count) }}
  </button>
</template>
