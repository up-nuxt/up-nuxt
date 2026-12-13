<script setup lang="ts">
defineOptions({ name: 'FixtureErrorPage' })

const counter = useFixtureCounterService()
</script>

<template>
  <p id="error-page">Fixture error app {{ counter.count.value }}</p>
</template>
