<script setup lang="ts">
defineProps<{ status: string }>();
</script>

<template>
  <span class="pill" :class="`pill--${status}`">{{ status }}</span>
</template>

<style scoped>
.pill {
  display: inline-block;
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  text-transform: capitalize;
  background: var(--gray-bg);
  color: var(--gray-fg);
}
.pill--queued { background: #eef2ff; color: #4338ca; }
.pill--processing { background: #fef9c3; color: #854d0e; }
.pill--extracted { background: #e0f2fe; color: #075985; }
.pill--notified { background: #dcfce7; color: #166534; }
.pill--failed { background: #fee2e2; color: #991b1b; }
</style>
