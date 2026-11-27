<script setup lang="ts">
defineProps<{ value: number | null }>();
</script>

<template>
  <span v-if="value" class="urgency" :class="{ hot: value >= 4 }" :title="`Urgency ${value} of 5`">
    <span v-for="i in 5" :key="i" class="dot" :class="{ on: i <= value }" />
    <span class="num">{{ value }}</span>
  </span>
  <span v-else class="muted">-</span>
</template>

<style scoped>
.urgency { display: inline-flex; align-items: center; gap: 3px; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--border); }
.dot.on { background: #64748b; }
.hot .dot.on { background: #dc2626; }
.num { margin-left: 6px; font-variant-numeric: tabular-nums; font-size: 12px; color: var(--muted); }
</style>
