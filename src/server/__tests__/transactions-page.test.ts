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

describe('Sammelaktionen mit Rückgängig', () => {
  it('ändert per Filter alle Treffer und stellt den vorherigen Zustand wieder her', async () => {
    const acc = await seedAccount();
    for (let i = 0; i < 3; i++) await seedTransaction(acc.id, { counterparty: 'Cafe', category: 'Sonstiges' });
    await seedTransaction(acc.id, { counterparty: 'Bäcker', category: 'Sonstiges' });

    const res = await api().post('/api/transactions/bulk').send({ filter: { counterparty: 'Cafe' }, category: 'Restaurant' });
    expect(res.body.updated).toBe(3);
    expect(res.body.previous).toHaveLength(3);
    expect((await api().get('/api/transactions/page?category=Restaurant')).body.total).toBe(3);

    await api().post('/api/transactions/restore').send({ items: res.body.previous });
    const page = (await api().get('/api/transactions/page?category=Sonstiges')).body;
    expect(page.total).toBe(4);
    expect(page.items.every((t: any) => !t.category_locked && t.category_source === null)).toBe(true);
  });

  it('filtert nach festgeschrieben und „nicht Kategorie“', async () => {
    const acc = await seedAccount();
    const a = await seedTransaction(acc.id, { counterparty: 'Cafe', category: 'Sonstiges' });
    await seedTransaction(acc.id, { counterparty: 'Cafe', category: 'Sonstiges' });
    await seedTransaction(acc.id, { counterparty: 'Cafe', category: 'Restaurant' });
    await api().post('/api/transactions/bulk').send({ ids: [a.id], category: 'Haushalt' });
    const res = await api().get('/api/transactions/page?counterparty=Cafe&locked=0&not_category=Restaurant');
    expect(res.body.total).toBe(1);
  });

  it('findet Buchungen über den Betrag in der Suche', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, { amount: 63.27, counterparty: 'Cafe' });
    await seedTransaction(acc.id, { amount: 12, counterparty: 'Bäcker' });
    expect((await api().get('/api/transactions/page?search=' + encodeURIComponent('63,27'))).body.total).toBe(1);
    expect((await api().get('/api/transactions/page?search=63.27')).body.total).toBe(1);
  });

  it('„alle von diesem Empfänger“ lässt festgeschriebene Buchungen in Ruhe', async () => {
    const acc = await seedAccount();
    const locked = await seedTransaction(acc.id, { counterparty: 'Cafe' });
    const free = await seedTransaction(acc.id, { counterparty: 'Cafe' });
    const clicked = await seedTransaction(acc.id, { counterparty: 'Cafe' });
    await api().post('/api/transactions/bulk').send({ ids: [locked.id], category: 'Haushalt' });
    await api().post('/api/transactions/bulk').send({ ids: [clicked.id], category: 'Restaurant' });
    await api().post('/api/transactions/bulk').send({ filter: { counterparty: 'Cafe', locked: '0', not_category: 'Restaurant', transfer: 'exclude' }, category: 'Restaurant' });
    const items = (await api().get('/api/transactions/page?counterparty=Cafe')).body.items;
    const byId = Object.fromEntries(items.map((t: any) => [t.id, t.category]));
    expect(byId[locked.id]).toBe('Haushalt');
    expect(byId[free.id]).toBe('Restaurant');
    expect(byId[clicked.id]).toBe('Restaurant');
  });
});

describe('Summen der Buchungsliste', () => {
  it('zählt Umbuchungen nicht als Einnahmen oder Ausgaben, nennt aber ihre Anzahl', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, { amount: 1000, direction: 'credit', counterparty: 'Arbeitgeber' });
    await seedTransaction(acc.id, { amount: 50, counterparty: 'Cafe' });
    const t = await seedTransaction(acc.id, { amount: 300, counterparty: 'Sparkonto' });
    await api().post('/api/transactions/bulk').send({ ids: [t.id], is_transfer: true });

    const res = await api().get('/api/transactions/page');
    expect(res.body.total).toBe(3);
    expect(res.body.transfers).toBe(1);
    expect(res.body.income).toBe(1000);
    expect(res.body.expenses).toBe(50);
  });
});

describe('Betragssuche und Export', () => {
  it('liest „1.200“ in der Suche als 1200 € und „12.50“ als 12,50 €', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, { amount: 1200, counterparty: 'Vermieter' });
    await seedTransaction(acc.id, { amount: 1.2, counterparty: 'Kaugummi' });
    await seedTransaction(acc.id, { amount: 12.5, counterparty: 'Imbiss' });
    const names = async (q: string) => (await api().get(`/api/transactions/page?search=${encodeURIComponent(q)}`)).body.items.map((t: any) => t.counterparty);
    expect(await names('1.200')).toEqual(['Vermieter']);
    expect(await names('12.50')).toEqual(['Imbiss']);
  });

  it('entschärft Formelzeichen am Anfang von Textspalten im CSV-Export', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, { amount: 5, counterparty: '=HYPERLINK("http://x")', description: '+49 170 123' });
    const res = await api().get('/api/transactions/export.csv');
    expect(res.text).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(res.text).toContain("'+49 170 123");
    // Der Betrag bleibt eine Zahl mit Vorzeichen
    expect(res.text).toContain(';-5,00;');
  });
});

describe('Suche', () => {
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
});
