<script setup lang="ts">
import { onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { api, INTENTS, STATUSES, type Lead, type LeadDetail, type LeadList } from './api';
import LeadDrawer from './components/LeadDrawer.vue';
import LeadTable from './components/LeadTable.vue';
import TestLeadForm from './components/TestLeadForm.vue';

const POLL_MS = 3000;

const filters = reactive({ status: '', intent: '', q: '' });
const leads = ref<Lead[]>([]);
const counts = ref<LeadList['counts']>({});
const total = ref(0);
const error = ref<string | null>(null);
const selectedId = ref<string | null>(null);
const selected = ref<LeadDetail | null>(null);
const showForm = ref(true);
const lastUpdated = ref<Date | null>(null);

async function refresh() {
  try {
    const [list, detail] = await Promise.all([
      api.listLeads(filters),
      selectedId.value ? api.getLead(selectedId.value) : Promise.resolve(null),
    ]);
    leads.value = list.items;
    counts.value = list.counts;
    total.value = list.total;
    selected.value = detail;
    lastUpdated.value = new Date();
    error.value = null;
  } catch (err) {
    error.value = `Cannot reach API: ${(err as Error).message}`;
  }
}

function select(id: string) {
  selectedId.value = id;
  void refresh();
}

function closeDrawer() {
  selectedId.value = null;
  selected.value = null;
}

// Debounce filter changes so typing in the search box doesn't spam the API.
let debounce: ReturnType<typeof setTimeout> | undefined;
watch(filters, () => {
  clearTimeout(debounce);
  debounce = setTimeout(refresh, 250);
});

// Poll while the tab is visible; jobs move queued -> processing -> extracted -> notified in seconds.
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  void refresh();
  timer = setInterval(() => {
    if (document.visibilityState === 'visible') void refresh();
  }, POLL_MS);
});
onUnmounted(() => clearInterval(timer));
</script>

<template>
  <div class="layout">
    <header class="topbar">
      <div>
        <h1>Lead Intake</h1>
        <p class="muted small">LLM extraction &middot; BullMQ queue &middot; n8n alerts</p>
      </div>
      <div class="stats">
        <button
          v-for="s in STATUSES"
          :key="s"
          class="stat"
          :class="{ active: filters.status === s }"
          @click="filters.status = filters.status === s ? '' : s"
        >
          <span class="stat-num">{{ counts[s] ?? 0 }}</span>
          <span class="stat-label">{{ s }}</span>
        </button>
      </div>
    </header>

    <main>
      <div class="toolbar">
        <select v-model="filters.status" aria-label="Filter by status">
          <option value="">All statuses</option>
          <option v-for="s in STATUSES" :key="s" :value="s">{{ s }}</option>
        </select>
        <select v-model="filters.intent" aria-label="Filter by intent">
          <option value="">All intents</option>
          <option v-for="i in INTENTS" :key="i" :value="i">{{ i.replace('_', ' ') }}</option>
        </select>
        <input v-model="filters.q" type="search" placeholder="Search name, company, message" />
        <span class="spacer" />
        <span class="muted small">{{ total }} leads<template v-if="lastUpdated"> &middot; updated {{ lastUpdated.toLocaleTimeString() }}</template></span>
        <button class="ghost" @click="refresh">Refresh</button>
        <button @click="showForm = !showForm">{{ showForm ? 'Hide form' : 'New test lead' }}</button>
      </div>

      <p v-if="error" class="banner">{{ error }}</p>

      <TestLeadForm v-if="showForm" @submitted="refresh" />

      <div class="card flush">
        <LeadTable :leads="leads" :selected-id="selectedId" @select="select" />
      </div>
    </main>

    <LeadDrawer v-if="selected" :lead="selected" @close="closeDrawer" />
  </div>
</template>

<style scoped>
.layout { max-width: 1280px; margin: 0 auto; padding: 24px; }
.topbar { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; flex-wrap: wrap; margin-bottom: 20px; }
h1 { margin: 0; font-size: 22px; }
.topbar p { margin: 4px 0 0; }
.stats { display: flex; gap: 8px; }
.stat { display: flex; flex-direction: column; align-items: flex-start; min-width: 86px; padding: 8px 12px; background: var(--surface); color: var(--fg); border: 1px solid var(--border); }
.stat.active { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
.stat-num { font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; }
.stat-label { font-size: 12px; color: var(--muted); text-transform: capitalize; }
main { display: flex; flex-direction: column; gap: 16px; }
.toolbar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.toolbar input { min-width: 240px; }
.spacer { flex: 1; }
.banner { background: #fef3c7; color: #92400e; padding: 10px 14px; border-radius: 8px; margin: 0; }
.flush { padding: 0; overflow-x: auto; }
</style>
