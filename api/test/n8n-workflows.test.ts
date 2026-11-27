import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface N8nWorkflow {
  name: string;
  nodes: Array<{ id: string; name: string; type: string; typeVersion: number; position: [number, number]; parameters: object }>;
  connections: Record<string, { main: Array<Array<{ node: string; type: string; index: number }>> }>;
}

const dir = path.resolve(import.meta.dirname, '../../n8n');
const files = readdirSync(dir).filter((f) => f.endsWith('.workflow.json'));

describe.each(files)('n8n workflow %s', (file) => {
  const wf = JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as N8nWorkflow;
  const names = new Set(wf.nodes.map((n) => n.name));

  it('has the shape of an n8n export', () => {
    expect(wf.name).toBeTruthy();
    expect(wf.nodes.length).toBeGreaterThan(1);
    for (const node of wf.nodes) {
      expect(node.type).toMatch(/^n8n-nodes-base\./);
      expect(typeof node.typeVersion).toBe('number');
      expect(node.position).toHaveLength(2);
      expect(node.parameters).toBeTypeOf('object');
    }
    expect(names.size).toBe(wf.nodes.length);
    expect(new Set(wf.nodes.map((n) => n.id)).size).toBe(wf.nodes.length);
  });

  it('only connects nodes that exist', () => {
    for (const [from, { main }] of Object.entries(wf.connections)) {
      expect(names).toContain(from);
      for (const target of main.flat()) expect(names).toContain(target.node);
    }
  });
});

it('alert workflow branches on urgency >= 4 and reports back to the API', () => {
  const wf = JSON.parse(readFileSync(path.join(dir, 'lead-alerts.workflow.json'), 'utf8')) as N8nWorkflow;
  const types = wf.nodes.map((n) => n.type);
  expect(types).toEqual(
    expect.arrayContaining(['n8n-nodes-base.webhook', 'n8n-nodes-base.if', 'n8n-nodes-base.slack', 'n8n-nodes-base.emailSend', 'n8n-nodes-base.httpRequest']),
  );
  expect(JSON.stringify(wf)).toContain('"operation":"gte"');
});
