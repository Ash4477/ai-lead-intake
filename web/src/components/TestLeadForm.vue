<script setup lang="ts">
import { reactive, ref } from 'vue';
import { api } from '../api';

const emit = defineEmits<{ submitted: [id: string] }>();

const samples = [
  {
    label: 'Urgent buyer',
    name: 'Sarah Lee',
    email: 'sarah@acme.io',
    source: 'website_form',
    body: "Hi, I'm Sarah from Acme Corp. Our current checkout vendor is closing and we need a replacement storefront ASAP. Budget is around $30k. Can you send a quote today?",
  },
  {
    label: 'Demo request',
    name: 'Bob Martinez',
    email: 'bob@globex.com',
    source: 'email',
    body: 'Hello, we are evaluating automation partners for next quarter. Could we book a demo call next month? Budget roughly 15k.',
  },
  {
    label: 'Spam',
    name: '',
    email: 'growth@seo-wizards.biz',
    source: 'email',
    body: 'We can get you 500 high-authority backlinks and rank your site #1 on Google. Reply now!',
  },
];

const form = reactive({ name: '', email: '', source: 'website_form', body: '' });
const busy = ref(false);
const message = ref<{ kind: 'ok' | 'error'; text: string } | null>(null);

function useSample(i: number) {
  const { label: _label, ...sample } = samples[i];
  // Make each sample unique so it is not deduplicated by the API's idempotency check.
  Object.assign(form, { ...sample, body: `${sample.body}\n\n(sent ${new Date().toLocaleTimeString()})` });
}

async function submit() {
  busy.value = true;
  message.value = null;
  try {
    const res = await api.submitLead({
      source: form.source,
      body: form.body,
      name: form.name || undefined,
      email: form.email || undefined,
    });
    message.value = {
      kind: 'ok',
      text: res.duplicate ? 'Duplicate: already received, no new job queued.' : 'Queued for extraction.',
    };
    emit('submitted', res.id);
    if (!res.duplicate) form.body = '';
  } catch (err) {
    message.value = { kind: 'error', text: (err as Error).message };
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <form class="card form" @submit.prevent="submit">
    <div class="row">
      <h2>Submit a test lead</h2>
      <div class="samples">
        <button v-for="(s, i) in samples" :key="s.label" type="button" class="ghost small" @click="useSample(i)">
          {{ s.label }}
        </button>
      </div>
    </div>
    <div class="grid">
      <label>Name <input v-model="form.name" autocomplete="off" /></label>
      <label>Email <input v-model="form.email" type="email" autocomplete="off" /></label>
      <label>
        Source
        <select v-model="form.source">
          <option value="website_form">website_form</option>
          <option value="email">email</option>
          <option value="linkedin">linkedin</option>
          <option value="api">api</option>
        </select>
      </label>
    </div>
    <label>Message <textarea v-model="form.body" rows="4" required placeholder="Paste a raw inbound message..." /></label>
    <div class="row">
      <span v-if="message" :class="message.kind === 'ok' ? 'ok' : 'error-text'">{{ message.text }}</span>
      <span v-else />
      <button type="submit" :disabled="busy || !form.body.trim()">{{ busy ? 'Sending...' : 'Send to intake' }}</button>
    </div>
  </form>
</template>

<style scoped>
.form { display: flex; flex-direction: column; gap: 12px; }
h2 { margin: 0; font-size: 16px; }
.row { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.samples { display: flex; gap: 6px; flex-wrap: wrap; }
.grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--muted); }
.ok { color: #166534; }
.error-text { color: #991b1b; }
@media (max-width: 640px) { .grid { grid-template-columns: 1fr; } }
</style>
