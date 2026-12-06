import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { createTestApp, api, cleanDatabase, seedAccount, seedTransaction, seedCategory } from './helpers.js';
import { prisma } from '../prisma.js';

// setup.ts ersetzt chat.js durch einen leeren Router – hier das echte Modul
const real = await vi.importActual<typeof import('../chat.js')>('../chat.js');

function tools() {
  const list = real.buildTools('test-user-id') as any[];
  return Object.fromEntries(list.map(t => [t.name, (input: any) => t.execute(input)]));
}

beforeAll(async () => {
  await createTestApp();
});
beforeEach(async () => {
  await cleanDatabase();
});

describe('Chat-Tools', () => {
  it('queryTransactions liefert Summen über alle Treffer und einen Link', async () => {
    const acc = await seedAccount();
    for (let i = 0; i < 5; i++) await seedTransaction(acc.id, { counterparty: 'REWE', category: 'Lebensmittel', amount: 10 });
    await seedTransaction(acc.id, { counterparty: 'Aral', category: 'Auto', amount: 60 });
    const res = await tools().queryTransactions({ category: 'Lebensmittel', limit: 2 });
    expect(res.shown).toBe(2);
    expect(res.total_count).toBe(5);
    expect(res.expenses).toBe(50);
    expect(res.link).toBe('/transactions?category=Lebensmittel');
  });

  it('ignoriert Platzhalter-Argumente (leere Strings, fremde Konto-/Gruppen-IDs, min 0)', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, { counterparty: 'REWE', category: 'Lebensmittel', amount: 40, bu_date: '2025-03-10' });
    await seedTransaction(acc.id, { counterparty: 'REWE', category: 'Lebensmittel', amount: 20, bu_date: '2025-04-10' });
    // So füllen kleinere Modelle im Strict-Modus alle Felder aus
    const res = await tools().aggregate({
      groupBy: 'category', category: 'Lebensmittel', direction: 'debit', dateFrom: '2025-03-01', dateTo: '2025-03-31',
      counterparty: '', search: '', min: 0, max: 10000, account_id: acc.id + 99, group_id: 1, year: null, month: null,
    });
    expect(res.total).toBe(40);
    // Gültige Konto-IDs bleiben wirksam
    const other = await seedAccount({ name: 'Zweitkonto', iban: 'DE02120300000000202051' });
    const none = await tools().aggregate({ groupBy: 'category', account_id: other.id });
    expect(none.total).toBe(0);
  });

  it('aggregate gruppiert und blendet Umbuchungen aus', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, { category: 'Lebensmittel', amount: 30 });
    await seedTransaction(acc.id, { category: 'Auto', amount: 70 });
    const t = await seedTransaction(acc.id, { category: 'Sonstiges', amount: 500 });
    await api().post('/api/transactions/bulk').send({ ids: [t.id], is_transfer: true });
    const res = await tools().aggregate({ groupBy: 'category' });
    expect(res.rows.map((r: any) => [r.key, r.expenses])).toEqual([['Auto', 70], ['Lebensmittel', 30]]);
    expect(res.rows[0].share_pct).toBe(70);
  });

  it('comparePeriods zeigt die größten Veränderungen zuerst', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, { category: 'Auto', amount: 50, bu_date: '2025-01-10' });
    await seedTransaction(acc.id, { category: 'Auto', amount: 250, bu_date: '2025-02-10' });
    await seedTransaction(acc.id, { category: 'Lebensmittel', amount: 100, bu_date: '2025-01-10' });
    await seedTransaction(acc.id, { category: 'Lebensmittel', amount: 90, bu_date: '2025-02-10' });
    const res = await tools().comparePeriods({ fromA: '2025-01-01', toA: '2025-01-31', fromB: '2025-02-01', toB: '2025-02-28' });
    expect(res.rows[0]).toMatchObject({ key: 'Auto', a: 50, b: 250, delta: 200, delta_pct: 400 });
    expect(res.delta).toBe(190);
  });

  it('Vorschlags-Tools ändern nichts', async () => {
    await seedCategory('Versicherungen');
    const acc = await seedAccount();
    await seedTransaction(acc.id, { counterparty: 'HUK Coburg' });
    const t = tools();
    const change = await t.proposeCategoryChange({ search: 'HUK', new_category: 'Versicherungen' });
    expect(change).toMatchObject({ proposal: 'category_change', count: 1, category_exists: true });
    const rule = await t.proposeRule({ pattern: 'HUK', category: 'Versicherungen' });
    expect(rule).toMatchObject({ proposal: 'rule', matches: 1, differing: 1, already_exists: false });

    const page = await api().get('/api/transactions/page?category=Versicherungen');
    expect(page.body.total).toBe(0);
    expect((await api().get('/api/category-rules')).body.filter((r: any) => r.pattern === 'HUK')).toHaveLength(0);
  });

  it('schlägt für Umbuchungen keine Kategorie vor und liest Beträge in deutscher Schreibweise', async () => {
    await seedCategory('Versicherungen');
    const acc = await seedAccount();
    await seedTransaction(acc.id, { counterparty: 'HUK Coburg' });
    const transfer = await seedTransaction(acc.id, { counterparty: 'HUK Depot' });
    await prisma.transaction.update({ where: { id: transfer.id }, data: { is_transfer: true } });
    const t = tools();
    expect(await t.proposeCategoryChange({ search: 'HUK', new_category: 'Versicherungen' })).toMatchObject({ count: 1 });

    expect(await t.proposeBudget({ category: 'Versicherungen', amount: '1.200' })).toMatchObject({ proposal: 'budget', amount: 1200 });
    expect(await t.proposeBudget({ category: ' Versicherungen ', amount: '1.200,50' })).toMatchObject({ category: 'Versicherungen', amount: 1200.5 });
    expect(await t.proposeBudget({ category: 'Versicherungen', amount: '12.50' })).toMatchObject({ amount: 12.5 });
    expect(await t.proposeBudget({ category: 'Gibtsnicht', amount: 50 })).toHaveProperty('error');
  });

  it('System-Prompt nennt Konten, Kategorien und Datenbereich', async () => {
    await seedCategory('Versicherungen');
    const acc = await seedAccount({ name: 'Giro' });
    await seedTransaction(acc.id, { bu_date: '2025-03-01' });
    const prompt = await real.buildSystemPrompt('test-user-id');
    expect(prompt).toContain(`${acc.id}: Giro`);
    expect(prompt).toContain('Versicherungen');
    expect(prompt).toContain('01.03.2025');
  });
});
