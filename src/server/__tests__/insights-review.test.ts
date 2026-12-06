import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { createTestApp, api, cleanDatabase, seedAccount, seedTransaction } from './helpers.js';

const ai = vi.hoisted(() => ({ json: vi.fn() }));
vi.mock('../aiProvider.js', async (orig) => ({ ...(await orig() as any), aiJson: (_userId: string, prompt: string) => ai.json(prompt) }));

/** Fakten, die das Modell bekommen hat (JSON-Block im Prompt) */
function factsOfLastCall() {
  const prompt = String(ai.json.mock.calls.at(-1)![0]);
  return JSON.parse(prompt.slice(prompt.indexOf('{'), prompt.indexOf('\n}\n') + 2));
}

beforeAll(async () => { await createTestApp(); });
beforeEach(async () => {
  await cleanDatabase();
  ai.json.mockReset();
  ai.json.mockResolvedValue({ headline: 'H', summary: 'S', highlights: [], tips: [] });
});

async function seedMonths(lastDay: string) {
  const acc = await seedAccount();
  for (const m of ['2025-09', '2025-10', '2025-11']) {
    await seedTransaction(acc.id, { bu_date: `${m}-01`, amount: 3000, direction: 'credit', category: 'Gehalt' });
    await seedTransaction(acc.id, { bu_date: `${m}-10`, amount: 900, category: 'Lebensmittel' });
  }
  await seedTransaction(acc.id, { bu_date: '2025-12-01', amount: 120, category: 'Lebensmittel' });
  await seedTransaction(acc.id, { bu_date: lastDay, amount: 80, category: 'Lebensmittel' });
}

describe('Monatsrückblick', () => {
  it('rechnet nach wenigen Tagen nichts aufs Monatsende hoch', async () => {
    await seedMonths('2025-12-02');
    const res = await api().post('/api/insights/review').send({ month: '2025-12' });
    expect(res.status).toBe(200);
    expect(res.body.preliminary).toBe(true);
    const facts = factsOfLastCall();
    expect(facts.monat_abgeschlossen).toBe(false);
    expect(facts.ausgaben_hochrechnung_monatsende).toBeNull();
    expect(facts.kategorien.every((k: any) => k.hochrechnung === undefined)).toBe(true);
  });

  it('rechnet ab der Monatsmitte hoch', async () => {
    await seedMonths('2025-12-20');
    await api().post('/api/insights/review').send({ month: '2025-12' });
    expect(factsOfLastCall().ausgaben_hochrechnung_monatsende).toBeGreaterThan(200);
  });

  it('ein abgeschlossener Vormonat ist kein Zwischenstand', async () => {
    await seedMonths('2025-12-02');
    const res = await api().post('/api/insights/review').send({ month: '2025-11' });
    expect(res.body.preliminary).toBe(false);
    const facts = factsOfLastCall();
    expect(facts.monat_abgeschlossen).toBe(true);
    expect(facts.ausgaben).toBe(900);
    expect(facts.ausgaben_hochrechnung_monatsende).toBeNull();
  });
});
