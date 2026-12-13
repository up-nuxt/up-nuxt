<script setup lang="ts">
const first = createScoreService(10)
const second = createService('score', 20)
</script>

<template>
  <div>
    <button
      type="button"
      @click="first.increment()"
    >
      First score {{ first.count.value }}
    </button>
    <button
      type="button"
      @click="second.increment()"
    >
      Second score {{ second.count.value }}
    </button>
  </div>
</template>
