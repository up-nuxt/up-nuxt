<script setup lang="ts">
import { createTimerService } from '#up-nuxt/services/app/client'

defineOptions({ name: 'ServiceCountdown' })

const timer = createTimerService(30)
</script>

<template>
  <p>Countdown {{ timer.remaining.value }}</p>
</template>
