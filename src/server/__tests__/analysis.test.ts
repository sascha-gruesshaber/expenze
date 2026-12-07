import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { createTestApp, api, cleanDatabase, seedAccount, seedTransaction, seedCategory, USER } from './helpers.js';
import { prisma } from '../prisma.js';

beforeAll(async () => { await createTestApp(); });
beforeEach(async () => { await cleanDatabase(); });

async function seedAnalysisData() {
  await seedCategory('Lebensmittel');
  await seedCategory('Gehalt & Lohn');
  await seedCategory('Sonstiges', { category_type: 'fallback' });

  const account = await seedAccount();
  await seedTransaction(account.id, { bu_date: '2025-01-15', amount: 50, direction: 'debit', category: 'Lebensmittel' });
  await seedTransaction(account.id, { bu_date: '2025-01-20', amount: 30, direction: 'debit', category: 'Lebensmittel' });
  await seedTransaction(account.id, { bu_date: '2025-01-05', amount: 3000, direction: 'credit', category: 'Gehalt & Lohn', counterparty: 'Arbeitgeber GmbH', counterparty_iban: 'DE09000000000000000001' });
  await seedTransaction(account.id, { bu_date: '2025-02-10', amount: 25, direction: 'debit', category: 'Sonstiges' });
  return account;
}

describe('GET /api/analysis/monthly', () => {
  it('returns monthly income and expenses', async () => {
    await seedAnalysisData();

    const res = await api().get('/api/analysis/monthly');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);

    const jan = res.body.find((m: any) => m.month === '2025-01');
    expect(jan).toBeDefined();
    expect(jan.income).toBe(3000);
    expect(jan.expenses).toBe(80);
  });
});

describe('GET /api/analysis/categories', () => {
  it('returns category breakdown for debit', async () => {
    await seedAnalysisData();

    const res = await api().get('/api/analysis/categories?year=2025&direction=debit');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);

    const lebensmittel = res.body.find((c: any) => c.category === 'Lebensmittel');
    expect(lebensmittel).toBeDefined();
    expect(lebensmittel.total).toBe(80);
    expect(lebensmittel.count).toBe(2);
  });
});

describe('GET /api/analysis/summary', () => {
  it('returns stats', async () => {
    await seedAnalysisData();

    const res = await api().get('/api/analysis/summary');
    expect(res.status).toBe(200);
    expect(res.body.stats).toBeDefined();
    expect(res.body.stats.total_transactions).toBe(4);
    expect(res.body.imports).toBeUndefined();
  });
});

describe('GET /api/analysis/daily', () => {
  it('returns daily spending heatmap data', async () => {
    await seedAnalysisData();

    const res = await api().get('/api/analysis/daily?year=2025');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);

    // Should have entries for debit days
    const jan15 = res.body.find((d: any) => d.day === '2025-01-15');
    expect(jan15).toBeDefined();
    expect(jan15.value).toBe(50);
  });
});

describe('Filter by account group', () => {
  it('summary filters by group_id', async () => {
    await seedCategory('Sonstiges');
    const a1 = await seedAccount({ name: 'Alt' });
    const a2 = await seedAccount({ name: 'Neu', iban: 'DE09000000000000000001' });
    const a3 = await seedAccount({ name: 'Fremd', iban: 'DE52000000000000000003' });

    await seedTransaction(a1.id, { amount: 100, direction: 'debit' });
    await seedTransaction(a2.id, { amount: 200, direction: 'debit' });
    await seedTransaction(a3.id, { amount: 500, direction: 'debit' });

    // Create a group with a1 and a2
    const group = await prisma.accountGroup.create({ data: { name: 'Merged', userId: USER } });
    await prisma.bankAccount.updateMany({ where: { id: { in: [a1.id, a2.id] } }, data: { group_id: group.id } });

    const res = await api().get(`/api/analysis/summary?group_id=${group.id}`);
    expect(res.status).toBe(200);
    // Should only include a1 (100) + a2 (200), not a3 (500)
    expect(res.body.stats.total_transactions).toBe(2);
    expect(res.body.stats.total_expenses).toBe(300);
  });
});

describe('GET /api/analysis/monthly mit Zeitraum', () => {
  it('Monatssummen zählen bei einem Zeitraum nur dessen Tage', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, { bu_date: '2025-03-05', amount: 10, direction: 'debit' });
    await seedTransaction(acc.id, { bu_date: '2025-03-20', amount: 30, direction: 'debit' });
    const res = await api().get('/api/analysis/monthly').query({ dateFrom: '2025-03-10', dateTo: '2025-03-31' });
    expect(res.body).toHaveLength(1);
    expect(res.body[0].expenses).toBe(30);
  });
});
