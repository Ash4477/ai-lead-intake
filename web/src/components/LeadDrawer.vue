<script setup lang="ts">
import { computed } from 'vue';
import type { LeadDetail } from '../api';
import StatusPill from './StatusPill.vue';

const props = defineProps<{ lead: LeadDetail }>();
defineEmits<{ close: [] }>();

const extractedJson = computed(() =>
  props.lead.extracted ? JSON.stringify(props.lead.extracted, null, 2) : null,
);
</script>

<template>
  <aside class="drawer" role="dialog" aria-label="Lead details" @keydown.esc="$emit('close')">
    <header>
      <div>
        <h2>{{ lead.name ?? lead.raw_name ?? 'Unknown sender' }}</h2>
        <div class="muted small">{{ lead.id }}</div>
      </div>
      <button class="ghost" aria-label="Close" @click="$emit('close')">&times;</button>
    </header>

    <dl class="meta">
      <dt>Status</dt><dd><StatusPill :status="lead.status" /></dd>
      <dt>Alert</dt>
      <dd>{{ lead.alert_status ?? 'pending' }}<span v-if="lead.alert_channels?.length"> via {{ lead.alert_channels.join(', ') }}</span></dd>
      <dt>Model</dt><dd>{{ lead.llm_provider ? `${lead.llm_provider} / ${lead.llm_model}` : '-' }}</dd>
      <dt>Source</dt><dd>{{ lead.source }}</dd>
    </dl>

    <p v-if="lead.last_error" class="error">Last error: {{ lead.last_error }}</p>

    <div class="compare">
      <section>
        <h3>Raw message</h3>
        <div class="muted small">{{ lead.raw_name ?? 'n/a' }} &lt;{{ lead.raw_email ?? 'n/a' }}&gt;</div>
        <pre class="raw">{{ lead.raw_body }}</pre>
      </section>
      <section>
        <h3>Extracted (LLM tool call)</h3>
        <pre v-if="extractedJson" class="json">{{ extractedJson }}</pre>
        <p v-else class="muted">Not extracted yet.</p>
      </section>
    </div>

    <section>
      <h3>Job runs</h3>
      <table v-if="lead.job_runs.length" class="runs">
        <tr v-for="run in lead.job_runs" :key="run.id">
          <td>#{{ run.attempt }}</td>
          <td>{{ run.status }}</td>
          <td class="muted">{{ run.duration_ms != null ? `${run.duration_ms} ms` : '' }}</td>
          <td class="error-text">{{ run.error }}</td>
        </tr>
      </table>
      <p v-else class="muted">No attempts yet.</p>
    </section>
  </aside>
</template>

<style scoped>
.drawer {
  position: fixed; top: 0; right: 0; bottom: 0; width: min(720px, 100vw);
  background: var(--surface); border-left: 1px solid var(--border);
  box-shadow: -8px 0 24px rgb(15 23 42 / 0.08); padding: 20px 24px; overflow-y: auto; z-index: 10;
}
header { display: flex; justify-content: space-between; align-items: flex-start; }
h2 { margin: 0 0 4px; font-size: 18px; }
h3 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); margin: 20px 0 8px; }
.meta { display: grid; grid-template-columns: 80px 1fr; gap: 6px 12px; margin: 16px 0 0; }
.meta dt { color: var(--muted); }
.meta dd { margin: 0; }
.compare { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
pre { white-space: pre-wrap; word-break: break-word; border-radius: 8px; padding: 12px; font-size: 12.5px; margin: 8px 0 0; }
.raw { background: var(--hover); }
.json { background: #0f172a; color: #e2e8f0; }
.error { background: #fee2e2; color: #991b1b; padding: 8px 12px; border-radius: 8px; }
.error-text { color: #991b1b; font-size: 12px; }
.runs td { padding: 4px 8px 4px 0; }
@media (max-width: 640px) { .compare { grid-template-columns: 1fr; } }
</style>
