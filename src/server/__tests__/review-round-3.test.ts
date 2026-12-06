import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { createTestApp, api, cleanDatabase, seedAccount, seedTransaction, seedCategory, seedRule } from './helpers.js';
import { prisma } from '../prisma.js';
import { stripAsync, runAnalysisScript } from '../chatScript.js';
import { monthOverview } from '../insights.js';

beforeAll(async () => { await createTestApp(); });
beforeEach(async () => { await cleanDatabase(); });

const USER = 'test-user-id';

describe('Chat-Skripte', () => {
  it('entfernt await/async nur außerhalb von Texten', () => {
    expect(stripAsync("const a = await f(); return 'await payment';")).toBe("const a = f(); return 'await payment';");
    expect(stripAsync('const g = async x => x; const h = async (y) => y; // await hier')).toBe('const g = x => x; const h = (y) => y; // await hier');
  });

  it('groupBy verträgt Schlüssel wie „constructor“; nicht darstellbare Ergebnisse werden null', async () => {
    const r = await runAnalysisScript("return Object.keys(groupBy([{k: 'constructor'}, {k: 'a'}], x => x.k));", {});
    expect(r.error).toBeUndefined();
    expect(r.result).toEqual(['constructor', 'a']);
    const fn = await runAnalysisScript('return () => 1;', {});
    expect(fn.error).toBeUndefined();
    expect(fn.result).toBeNull();
  });
});

describe('Chat-Verläufe', () => {
  it('lädt einen Verlauf trotz einer unlesbaren Nachricht', async () => {
    const now = new Date().toISOString();
    await prisma.chatThread.create({ data: { id: 't1', userId: USER, title: 'Test', created_at: now, updated_at: now } });
    await prisma.chatMessage.createMany({
      data: [
        { id: 't1:0', thread_id: 't1', position: 0, data: JSON.stringify({ id: 'a', role: 'user' }), created_at: now },
        { id: 't1:1', thread_id: 't1', position: 1, data: '{kaputt', created_at: now },
      ],
    });
    const res = await api().get('/api/chat/threads/t1');
    expect(res.status).toBe(200);
    expect(res.body.messages).toEqual([{ id: 'a', role: 'user' }]);
    await prisma.chatThread.deleteMany({ where: { id: 't1' } });
  });
});

describe('Konten und Vorlagen', () => {
  it('lehnt beim Ändern eine IBAN ab, die schon ein anderes Konto hat, und speichert sie ohne Leerzeichen', async () => {
    const a = await seedAccount({ iban: 'DE02120300000000202051' });
    const b = await seedAccount({ iban: null as any });
    const clash = await api().patch(`/api/accounts/${b.id}`).send({ iban: 'de02 1203 0000 0000 2020 51' });
    expect(clash.status).toBe(409);
    const ok = await api().patch(`/api/accounts/${b.id}`).send({ iban: 'de89 3704 0044 0532 0130 00' });
    expect(ok.status).toBe(200);
    expect(ok.body.iban).toBe('DE89370400440532013000');
    expect((await api().patch(`/api/accounts/${a.id}`).send({ name: '  ' })).status).toBe(400);
  });

  it('ändert keine eingebauten Vorlagen', async () => {
    const builtin = await prisma.bankTemplate.findFirst({ where: { is_builtin: true } });
    if (!builtin) return;
    const res = await api().patch(`/api/bank-templates/${builtin.id}`).send({ name: 'Gekapert' });
    expect(res.status).toBe(404);
    expect((await prisma.bankTemplate.findUnique({ where: { id: builtin.id } }))!.name).toBe(builtin.name);
  });
});

describe('Zurücksetzen', () => {
  it('nimmt gespeicherte Rückblicke und KI-Vorschläge mit, andere Einstellungen bleiben', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, {});
    await prisma.setting.createMany({ data: [
      { userId: USER, key: 'monthly_review_2025-01', value: '{}' },
      { userId: USER, key: 'ai_model', value: 'x' },
    ] });
    const res = await api().post('/api/reset/transactions');
    expect(res.status).toBe(200);
    expect(await prisma.transaction.count()).toBe(0);
    const keys = (await prisma.setting.findMany({ where: { userId: USER } })).map(s => s.key);
    expect(keys).toContain('ai_model');
    expect(keys).not.toContain('monthly_review_2025-01');
  });
});

describe('Buchungen', () => {
  it('nimmt % und _ in der Suche wörtlich', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, { description: 'Rabatt 10% Aktion' });
    await seedTransaction(acc.id, { description: 'Miete' });
    const pct = await api().get('/api/transactions/page').query({ search: '%' });
    expect(pct.body.total).toBe(1);
    const under = await api().get('/api/transactions/page').query({ search: '_' });
    expect(under.body.total).toBe(0);
    expect((await api().get('/api/transactions/page').query({ account_id: 'abc' })).status).toBe(200);
  });

  it('Monatssummen zählen bei einem Zeitraum nur dessen Tage', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, { bu_date: '2025-03-05', amount: 10, direction: 'debit' });
    await seedTransaction(acc.id, { bu_date: '2025-03-20', amount: 30, direction: 'debit' });
    const res = await api().get('/api/analysis/monthly').query({ dateFrom: '2025-03-10', dateTo: '2025-03-31' });
    expect(res.body).toHaveLength(1);
    expect(res.body[0].expenses).toBe(30);
  });
});

describe('Kategorien', () => {
  it('Löschen nach „Sonstiges“ gibt die Buchungen wieder frei und entfernt die Regeln', async () => {
    await seedCategory('Sonstiges');
    const cat = await seedCategory('Hobby');
    const acc = await seedAccount();
    const tx = await seedTransaction(acc.id, { category: 'Hobby' });
    await prisma.transaction.update({ where: { id: tx.id }, data: { category_locked: true, category_source: 'user' } });
    await seedRule({ category: 'Hobby', pattern: 'BASTEL' });
    const res = await api().post(`/api/categories/${cat.id}/delete`).send({ replacement_category: '   ' });
    expect(res.status).toBe(200);
    const after = await prisma.transaction.findUnique({ where: { id: tx.id } });
    expect(after).toMatchObject({ category: 'Sonstiges', category_locked: false, category_source: null });
    expect(await prisma.categoryRule.count({ where: { category: { in: ['Hobby', 'Sonstiges'] } } })).toBe(0);
  });

  it('„alle von diesem Empfänger“ lässt Umbuchungen und Buchungen ohne Empfänger in Ruhe', async () => {
    const acc = await seedAccount();
    const a = await seedTransaction(acc.id, { counterparty: 'REWE', category: 'Sonstiges' });
    const transfer = await seedTransaction(acc.id, { counterparty: 'REWE', category: 'Sonstiges' });
    await prisma.transaction.update({ where: { id: transfer.id }, data: { is_transfer: true } });
    const res = await api().post('/api/transactions/recategorize').send({ transaction_id: a.id, category: ' Lebensmittel ', mode: 'counterparty' });
    expect(res.status).toBe(200);
    expect(res.body.updated).toBe(1);
    expect((await prisma.transaction.findUnique({ where: { id: a.id } }))!.category).toBe('Lebensmittel');
    expect((await prisma.transaction.findUnique({ where: { id: transfer.id } }))!.category).toBe('Sonstiges');

    const none = await seedTransaction(acc.id, { counterparty: '' });
    const bad = await api().post('/api/transactions/recategorize').send({ transaction_id: none.id, category: 'X', mode: 'counterparty' });
    expect(bad.status).toBe(400);
  });
});

describe('Monatsübersicht', () => {
  it('Lastschrift in einer Einnahmekategorie mindert die Einnahmen; Netto-Erstattung mindert die Ausgaben', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, { bu_date: '2025-05-02', amount: 3000, direction: 'credit', category: 'Gehalt' });
    await seedTransaction(acc.id, { bu_date: '2025-05-10', amount: 200, direction: 'debit', category: 'Gehalt' });
    await seedTransaction(acc.id, { bu_date: '2025-05-11', amount: 100, direction: 'debit', category: 'Lebensmittel' });
    // Kleidung: früher gekauft, im Mai nur die Erstattung
    await seedTransaction(acc.id, { bu_date: '2025-04-11', amount: 80, direction: 'debit', category: 'Kleidung' });
    await seedTransaction(acc.id, { bu_date: '2025-05-12', amount: 50, direction: 'credit', category: 'Kleidung' });
    const ov = await monthOverview(USER, '2025-05');
    expect(ov.income).toBe(2800);
    expect(ov.expenses).toBe(50);
    expect(ov.categories.find(c => c.category === 'Kleidung')!.spent).toBe(0);
  });
});
