import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { createTestApp, api, cleanDatabase, seedAccount, seedTransaction, seedCategory } from './helpers.js';

// KI-Antwort: jede Gruppe → „Versicherungen“
vi.mock('../aiProvider.js', async (orig) => {
  const actual = await orig<typeof import('../aiProvider.js')>();
  return {
    ...actual,
    aiJson: vi.fn(async (_userId: string, prompt: string) => {
      const m = prompt.match(/Zu kategorisierende Empfängergruppen:\n([\s\S]*?)\n\nHinweise/);
      const entries = JSON.parse(m![1]);
      return { results: entries.map((e: any) => ({ index: e.index, category: 'Versicherungen', confidence: 'high', reason: 'Gläubiger-ID' })) };
    }),
  };
});

beforeAll(async () => {
  await createTestApp();
});
beforeEach(async () => {
  await cleanDatabase();
});

async function refreshAndWait() {
  const { refreshSuggestions } = await import('../categorySuggestions.js');
  await refreshSuggestions('test-user-id');
  return (await api().get('/api/suggestions')).body;
}

describe('KI-Vorschläge', () => {
  it('gruppiert offene Buchungen und speichert Vorschläge mit Begründung', async () => {
    await seedCategory('Versicherungen');
    const acc = await seedAccount();
    await seedTransaction(acc.id, { counterparty: 'HUK Coburg', bu_date: '2025-01-01' });
    await seedTransaction(acc.id, { counterparty: 'HUK Coburg', bu_date: '2025-02-01' });
    await seedTransaction(acc.id, { counterparty: 'Bäcker', bu_date: '2025-02-03' });

    const list = await refreshAndWait();
    expect(list.items).toHaveLength(2);
    const huk = list.items.find((s: any) => s.counterparty === 'HUK Coburg');
    expect(huk.tx_count).toBe(2);
    expect(huk.reason).toBe('Gläubiger-ID');
    expect(huk.samples).toHaveLength(2);
  });

  it('übernimmt einen Vorschlag, markiert Herkunft und legt eine Regel an', async () => {
    await seedCategory('Versicherungen');
    const acc = await seedAccount();
    await seedTransaction(acc.id, { counterparty: 'HUK Coburg' });
    const list = await refreshAndWait();

    const res = await api().post(`/api/suggestions/${list.items[0].id}/decide`).send({ action: 'accept', create_rule: true });
    expect(res.body.updated).toBe(1);
    expect(res.body.rule_created).toBe(true);

    const page = await api().get('/api/transactions/page?category=Versicherungen');
    expect(page.body.items[0].category_source).toBe('ai');
    expect((await api().get('/api/suggestions')).body.items).toHaveLength(0);
  });

  it('schlägt abgelehnte Gruppen erst bei neuen Buchungen wieder vor', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, { counterparty: 'Unbekannt GmbH' });
    let list = await refreshAndWait();
    await api().post(`/api/suggestions/${list.items[0].id}/decide`).send({ action: 'reject' });

    list = await refreshAndWait();
    expect(list.items).toHaveLength(0);
    expect(list.unsuggested).toBe(0);

    await seedTransaction(acc.id, { counterparty: 'Unbekannt GmbH' });
    list = await refreshAndWait();
    expect(list.items).toHaveLength(1);
    expect(list.items[0].tx_count).toBe(2);
  });

  it('schlägt nach „Annehmen“ ohne Regel schon die nächste neue Buchung wieder vor', async () => {
    await seedCategory('Versicherungen');
    const acc = await seedAccount();
    for (const d of ['2025-01-01', '2025-02-01', '2025-03-01']) await seedTransaction(acc.id, { counterparty: 'HUK Coburg', bu_date: d });
    let list = await refreshAndWait();
    await api().post(`/api/suggestions/${list.items[0].id}/decide`).send({ action: 'accept' });

    await seedTransaction(acc.id, { counterparty: 'HUK Coburg', bu_date: '2025-04-01' });
    list = await refreshAndWait();
    expect(list.items).toHaveLength(1);
    expect(list.items[0].tx_count).toBe(1);
  });

  it('nimmt offene Vorschläge beim Umbenennen mit und verwirft sie beim Löschen der Kategorie', async () => {
    const cat = await seedCategory('Versicherungen');
    await seedCategory('Sonstiges', { category_type: 'fallback' });
    const acc = await seedAccount();
    await seedTransaction(acc.id, { counterparty: 'HUK Coburg' });
    await refreshAndWait();

    await api().patch(`/api/categories/${cat.id}`).send({ name: 'Absicherung' });
    let list = (await api().get('/api/suggestions')).body;
    expect(list.items[0].suggested_category).toBe('Absicherung');

    expect((await api().post(`/api/categories/${cat.id}/delete`).send({ replacement_category: 'Absicherung' })).status).toBe(400);
    await api().post(`/api/categories/${cat.id}/delete`).send({ replacement_category: 'Sonstiges' });
    list = (await api().get('/api/suggestions')).body;
    expect(list.items).toHaveLength(0);
  });

  it('„Sonstiges passt“ schreibt die Buchungen fest', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, { counterparty: 'Flohmarkt' });
    const list = await refreshAndWait();
    await api().post(`/api/suggestions/${list.items[0].id}/decide`).send({ action: 'keep' });
    const after = await refreshAndWait();
    expect(after.open_groups).toBe(0);
  });
});

describe('Regeln', () => {
  it('zeigt eine Vorschau der Treffer', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, { counterparty: 'REWE Markt', category: 'Sonstiges' });
    await seedTransaction(acc.id, { counterparty: 'REWE Getränke', category: 'Lebensmittel' });
    const res = await api().post('/api/category-rules/preview').send({ pattern: 'rewe', match_field: 'counterparty', match_type: 'keyword', category: 'Lebensmittel' });
    expect(res.body.matches).toBe(2);
    expect(res.body.differing).toBe(1);
  });

  it('wendet Regeln erneut an, lässt festgeschriebene aber in Ruhe', async () => {
    const acc = await seedAccount();
    const free = await seedTransaction(acc.id, { counterparty: 'REWE', description: 'REWE MARKT' });
    const locked = await seedTransaction(acc.id, { counterparty: 'REWE', description: 'REWE MARKT' });
    await api().post('/api/transactions/bulk').send({ ids: [locked.id], category: 'Haushalt' });
    await api().post('/api/category-rules').send({ category: 'Lebensmittel', pattern: 'REWE', match_field: 'description', match_type: 'keyword' });

    const dry = await api().post('/api/category-rules/apply').send({ dry_run: true });
    expect(dry.body.changed).toBe(1);
    await api().post('/api/category-rules/apply').send({});
    const page = await api().get('/api/transactions/page?category=Lebensmittel');
    expect(page.body.items.map((t: any) => t.id)).toEqual([free.id]);
  });

  it('trifft Regeln auf IBAN exakt', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, { counterparty: 'X', counterparty_iban: 'DE02120300000000202051' });
    const res = await api().post('/api/category-rules/preview').send({ pattern: 'DE02 1203 0000 0000 2020 51', match_field: 'counterparty_iban' });
    expect(res.body.matches).toBe(1);
  });
});
