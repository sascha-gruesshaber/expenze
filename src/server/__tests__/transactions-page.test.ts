import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { createTestApp, api, cleanDatabase, seedAccount, seedTransaction } from './helpers.js';

beforeAll(async () => {
  await createTestApp();
});
beforeEach(async () => {
  await cleanDatabase();
});

describe('GET /api/transactions/page', () => {
  it('liefert Seiten mit Gesamtzahl und Summen über den ganzen Filter', async () => {
    const account = await seedAccount();
    for (let i = 0; i < 5; i++) {
      await seedTransaction(account.id, { bu_date: `2025-01-0${i + 1}`, amount: 10, direction: 'debit' });
    }
    await seedTransaction(account.id, { bu_date: '2025-01-09', amount: 100, direction: 'credit', counterparty: 'Arbeitgeber' });

    const res = await api().get('/api/transactions/page?limit=2');
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(2);
    expect(res.body.total).toBe(6);
    expect(res.body.expenses).toBe(50);
    expect(res.body.income).toBe(100);
    expect(res.body.next_offset).toBe(2);

    const last = await api().get('/api/transactions/page?limit=2&offset=4');
    expect(last.body.items).toHaveLength(2);
    expect(last.body.next_offset).toBeNull();
  });

  it('filtert nach Betragsbereich und sortiert nach Betrag', async () => {
    const account = await seedAccount();
    await seedTransaction(account.id, { amount: 5 });
    await seedTransaction(account.id, { amount: 50 });
    await seedTransaction(account.id, { amount: 500 });

    const res = await api().get('/api/transactions/page?min=10&max=1000&sort=amount&order=asc');
    expect(res.body.items.map((t: any) => t.amount)).toEqual([50, 500]);
  });

  it('sucht auch im Verwendungszweck', async () => {
    const account = await seedAccount();
    const tx = await seedTransaction(account.id, { description: 'Lastschrift', counterparty: 'Stadtwerke' });
    const { prisma } = await import('../prisma.js');
    await prisma.transaction.update({ where: { id: tx.id }, data: { purpose: 'Abschlag Strom Kd-Nr 4711' } });

    const res = await api().get('/api/transactions/page?search=4711');
    expect(res.body.total).toBe(1);
  });
});

describe('Bearbeiten', () => {
  it('setzt Kategorie per Sammelaktion und sperrt sie', async () => {
    const account = await seedAccount();
    const a = await seedTransaction(account.id);
    const b = await seedTransaction(account.id);

    const res = await api().post('/api/transactions/bulk').send({ ids: [a.id, b.id], category: 'Haushalt' });
    expect(res.body.updated).toBe(2);

    const page = await api().get('/api/transactions/page?category=Haushalt');
    expect(page.body.total).toBe(2);
    expect(page.body.items[0].category_source).toBe('user');
    expect(page.body.items[0].category_locked).toBeTruthy();
  });

  it('speichert eine Notiz', async () => {
    const account = await seedAccount();
    const tx = await seedTransaction(account.id);
    await api().patch(`/api/transactions/${tx.id}`).send({ note: 'Geschenk für Oma' });
    const page = await api().get('/api/transactions/page?search=Oma');
    expect(page.body.total).toBe(1);
  });

  it('exportiert CSV', async () => {
    const account = await seedAccount();
    await seedTransaction(account.id, { amount: 12.5, direction: 'debit' });
    const res = await api().get('/api/transactions/export.csv');
    expect(res.status).toBe(200);
    expect(res.text).toContain('-12,50');
  });
});
