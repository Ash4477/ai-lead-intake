<script setup lang="ts">
import type { Lead } from '../api';
import StatusPill from './StatusPill.vue';
import UrgencyMeter from './UrgencyMeter.vue';

defineProps<{ leads: Lead[]; selectedId: string | null }>();
defineEmits<{ select: [id: string] }>();

const timeAgo = (iso: string) => {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
};
</script>

<template>
  <table class="table">
    <thead>
      <tr>
        <th>Status</th>
        <th>Lead</th>
        <th>Intent</th>
        <th>Urgency</th>
        <th>Budget</th>
        <th>Summary</th>
        <th>Source</th>
        <th>Received</th>
      </tr>
    </thead>
    <tbody>
      <tr
        v-for="lead in leads"
        :key="lead.id"
        :class="{ selected: lead.id === selectedId }"
        tabindex="0"
        @click="$emit('select', lead.id)"
        @keydown.enter="$emit('select', lead.id)"
      >
        <td><StatusPill :status="lead.status" /></td>
        <td>
          <div class="strong">{{ lead.name ?? lead.raw_name ?? 'Unknown' }}</div>
          <div class="muted small">{{ lead.company ?? lead.email ?? lead.raw_email ?? '' }}</div>
        </td>
        <td>{{ lead.intent?.replace('_', ' ') ?? '-' }}</td>
        <td><UrgencyMeter :value="lead.urgency" /></td>
        <td class="small">{{ lead.budget_range?.replace('_', '-') ?? '-' }}</td>
        <td class="summary">{{ lead.summary ?? lead.raw_body }}</td>
        <td class="small muted">{{ lead.source }}</td>
        <td class="small muted nowrap">{{ timeAgo(lead.created_at) }}</td>
      </tr>
      <tr v-if="leads.length === 0">
        <td colspan="8" class="empty">No leads yet. Submit a test lead to see the pipeline in action.</td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
.table { width: 100%; border-collapse: collapse; background: var(--surface); }
th { text-align: left; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); padding: 10px 12px; border-bottom: 1px solid var(--border); }
td { padding: 10px 12px; border-bottom: 1px solid var(--border); vertical-align: top; }
tbody tr { cursor: pointer; }
tbody tr:hover, tbody tr.selected { background: var(--hover); }
.summary { max-width: 380px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.empty { text-align: center; color: var(--muted); padding: 40px; cursor: default; }
.nowrap { white-space: nowrap; }
</style>
