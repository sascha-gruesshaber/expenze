import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { createTestApp, api, cleanDatabase, seedAccount, seedTransaction, seedCategory, USER } from './helpers.js';
import { prisma } from '../prisma.js';
import { detectTransfers, migrateTransferCategories, releaseRecategorizedTransfers } from '../flows.js';

beforeAll(async () => {
  await createTestApp();
});
beforeEach(async () => {
  await cleanDatabase();
});

const TAGESGELD = 'DE36000000000000202051';
const months = ['2025-01', '2025-02', '2025-03'];

/** Giro mit Gehalt, Konsum und monatlicher Überweisung aufs Tagesgeld; im März kommen 300 € zurück. */
async function seedGiro() {
  const giro = await seedAccount({ name: 'Giro' });
  for (const m of months) {
    await seedTransaction(giro.id, { bu_date: `${m}-01`, amount: 3000, direction: 'credit', category: 'Gehalt', counterparty: 'Arbeitgeber' });
    await seedTransaction(giro.id, { bu_date: `${m}-10`, amount: 1000, category: 'Lebensmittel' });
    await seedTransaction(giro.id, { bu_date: `${m}-02`, amount: 500, category: 'Sparen', counterparty: 'Max Muster', counterparty_iban: TAGESGELD });
  }
  await seedTransaction(giro.id, { bu_date: '2025-03-20', amount: 300, direction: 'credit', category: 'Sparen', counterparty: 'Max Muster', counterparty_iban: TAGESGELD });
  return giro;
}

describe('Konto ohne Auszüge', () => {
  it('verknüpft Buchungen über die IBAN und rechnet Sparen netto', async () => {
    await seedGiro();
    const created = await api().post('/api/accounts').send({
      name: 'Tagesgeld', account_type: 'savings', iban: 'DE36 0000 0000 0000 2020 51', anchor_balance: 10000, anchor_date: '2024-12-31',
    });
    expect(created.status).toBe(200);
    expect(created.body.is_virtual).toBe(true);
    expect(created.body.linked).toBe(4);

    const res = await api().get('/api/flows?year=2025');
    expect(res.body.income).toBe(9000);
    expect(res.body.expenses).toBe(3000);
    expect(res.body.saved).toEqual({ total: 6000, accounts: 1200, rest: 4800 });
    expect(res.body.savings_rate).toBe(67);
    expect(res.body.accounts).toHaveLength(1);
    expect(res.body.accounts[0]).toMatchObject({ name: 'Tagesgeld', zone: 'savings', in: 1500, out: 300, net: 1200, balance: 11200 });
    const march = res.body.months.find((m: any) => m.month === '2025-03');
    expect(march.saved_accounts).toBe(200);
    expect(march.rest).toBe(1800);

    // Zeitraum vor dem Stichtag rückwärts, danach vorwärts gerechnet
    const feb = await api().get('/api/flows?year=2025&month=2');
    expect(feb.body.accounts[0].balance).toBe(11000);

    const list = await api().get('/api/accounts');
    const tg = list.body.find((a: any) => a.name === 'Tagesgeld');
    expect(tg).toMatchObject({ balance: 11200, linked_count: 4, transaction_count: 0 });
  });

  it('erkennt Gegenkonten am Namen und trennt die Vermietung vom Sparen', async () => {
    const giro = await seedAccount({ name: 'Giro' });
    await seedTransaction(giro.id, { bu_date: '2025-01-01', amount: 4000, direction: 'credit', category: 'Gehalt' });
    await seedTransaction(giro.id, { bu_date: '2025-01-05', amount: 200, counterparty: 'Trade  Republic Bank' });
    await seedTransaction(giro.id, { bu_date: '2025-01-06', amount: 800, counterparty: 'Mietkonto Whg 1' });
    await seedTransaction(giro.id, { bu_date: '2025-01-10', amount: 1500, category: 'Wohnen' });

    await api().post('/api/accounts').send({ name: 'ETF', account_type: 'investment', match_rules: { names: ['trade republic bank'] } });
    await api().post('/api/accounts').send({ name: 'Wohnung 1', account_type: 'rental', match_rules: { names: ['Mietkonto Whg 1'] } });

    const res = await api().get('/api/flows');
    expect(res.body.expenses).toBe(1500);
    expect(res.body.rental.net).toBe(800);
    // gespart = Einnahmen − Ausgaben − Zuschuss zur Vermietung
    expect(res.body.saved).toEqual({ total: 1700, accounts: 200, rest: 1500 });
    expect(res.body.accounts.map((a: any) => [a.name, a.net, a.balance])).toEqual([['ETF', 200, null], ['Wohnung 1', 800, null]]);
  });

  it('löst die Kategorien Umbuchung und Sparen auf: Buchungen werden Umbuchungen, Kategorien, Regeln und Budgets entfallen', async () => {
    await seedCategory('Sonstiges', { category_type: 'fallback' });
    await seedCategory('Sparen', { category_type: 'savings' });
    await seedCategory('Umbuchung', { category_type: 'transfer' });
    const giro = await seedGiro();
    await seedTransaction(giro.id, { bu_date: '2025-01-06', amount: 800, category: 'Umbuchung', counterparty: 'Altes Konto' });
    // vom Nutzer ausdrücklich „keine Umbuchung“: bleibt eine normale Buchung
    const fest = await seedTransaction(giro.id, { bu_date: '2025-01-07', amount: 50, category: 'Umbuchung', counterparty: 'Netto' });
    await prisma.transaction.update({ where: { id: fest.id }, data: { transfer_locked: true } });
    await prisma.categoryRule.create({ data: { category: 'Sparen', pattern: 'Sparrate', priority: 10, userId: USER } });
    await prisma.budget.create({ data: { category: 'Sparen', amount: 500, userId: USER } });

    expect(await migrateTransferCategories(USER)).toEqual({ categories: ['Sparen', 'Umbuchung'], transactions: 6, marked: 5, rules: 1 });
    expect(await prisma.category.count({ where: { name: { in: ['Sparen', 'Umbuchung'] } } })).toBe(0);
    expect(await prisma.categoryRule.count()).toBe(0);
    expect(await prisma.budget.count()).toBe(0);
    expect(await prisma.transaction.count({ where: { category: { in: ['Sparen', 'Umbuchung'] } } })).toBe(0);
    expect(await prisma.transaction.findUniqueOrThrow({ where: { id: fest.id } })).toMatchObject({ is_transfer: false, category: 'Sonstiges', category_locked: false });

    // Offene Umbuchungen zählen nirgends mit und stehen als Vorschläge für eigene Konten da
    const res = await api().get('/api/flows?year=2025');
    expect(res.body.expenses).toBe(3050);
    expect(res.body.saved).toEqual({ total: 5950, accounts: 0, rest: 5950 });
    const names = (await api().get('/api/flows/candidates')).body.items.map((c: any) => c.name);
    expect(names).toEqual(['Max Muster', 'Altes Konto']);

    // Mit Konto wird daraus Sparen; ein zweiter Lauf tut nichts
    await api().post('/api/accounts').send({ name: 'Tagesgeld', account_type: 'savings', iban: TAGESGELD });
    expect((await api().get('/api/flows?year=2025')).body.saved).toEqual({ total: 5950, accounts: 1200, rest: 4750 });
    expect(await migrateTransferCategories(USER)).toBeNull();
  });

  it('lehnt eine IBAN ab, die schon zu einem Konto gehört, und verlangt Stand und Stichtag zusammen', async () => {
    await seedAccount({ iban: TAGESGELD });
    const dup = await api().post('/api/accounts').send({ name: 'Doppelt', iban: TAGESGELD });
    expect(dup.status).toBe(409);
    const half = await api().post('/api/accounts').send({ name: 'Halb', anchor_balance: 100 });
    expect(half.status).toBe(400);
  });

  it('löst die Verknüpfungen beim Löschen und bei geänderter IBAN', async () => {
    await seedGiro();
    const { body: acc } = await api().post('/api/accounts').send({ name: 'Tagesgeld', iban: TAGESGELD });
    expect(await prisma.transaction.count({ where: { transfer_account_id: acc.id } })).toBe(4);

    await api().patch(`/api/accounts/${acc.id}`).send({ iban: 'DE57000000000000000010' });
    expect(await prisma.transaction.count({ where: { is_transfer: true } })).toBe(0);

    await api().patch(`/api/accounts/${acc.id}`).send({ iban: TAGESGELD });
    expect(await prisma.transaction.count({ where: { transfer_account_id: acc.id } })).toBe(4);

    // Gelöschtes Konto: Die Buchungen bleiben Umbuchungen ohne Gegenkonto und werden nicht zu Ausgaben
    await api().delete(`/api/accounts/${acc.id}`);
    expect(await prisma.transaction.count({ where: { transfer_account_id: { not: null } } })).toBe(0);
    expect(await prisma.transaction.count({ where: { is_transfer: true } })).toBe(4);
    expect((await api().get('/api/flows/candidates')).body.items).toHaveLength(1);
  });

  it('verknüpft von Hand markierte Umbuchungen, sobald das passende Konto angelegt wird', async () => {
    const giro = await seedGiro();
    const rows = await prisma.transaction.findMany({ where: { account_id: giro.id, category: 'Sparen' } });
    await api().post('/api/transactions/bulk').send({ ids: rows.map(r => r.id), is_transfer: true });
    expect(await prisma.transaction.count({ where: { is_transfer: true, transfer_locked: true, transfer_account_id: null } })).toBe(4);

    // Ein normaler Lauf lässt sie in Ruhe, das neue Konto mit dieser IBAN bekommt sie
    await seedAccount({ name: 'Anderes', iban: 'DE41000000000000000007' });
    expect(await detectTransfers(USER)).toBe(0);
    const { body: acc } = await api().post('/api/accounts').send({ name: 'Tagesgeld', iban: TAGESGELD });
    expect(acc.linked).toBe(4);
    expect(await prisma.transaction.count({ where: { transfer_account_id: acc.id } })).toBe(4);
    expect((await api().get('/api/flows/candidates')).body.items).toHaveLength(0);
  });
});

describe('Umbuchungen zwischen Konten mit Auszügen', () => {
  it('zählt eine Umbuchung einmal, auch wenn beide Seiten importiert sind', async () => {
    const giro = await seedAccount({ name: 'Giro', iban: 'DE09000000000000000001' });
    const spar = await seedAccount({ name: 'Sparkonto', iban: 'DE79000000000000000002', account_type: 'savings' });
    await seedTransaction(giro.id, { bu_date: '2025-01-01', amount: 2000, direction: 'credit', category: 'Gehalt' });
    await seedTransaction(giro.id, { bu_date: '2025-01-02', amount: 500, counterparty: 'Ich' });
    await seedTransaction(spar.id, { bu_date: '2025-01-03', amount: 500, direction: 'credit', counterparty: 'Ich' });
    // Zinsen auf dem Sparkonto sind keine Umbuchung
    await seedTransaction(spar.id, { bu_date: '2025-01-31', amount: 12, direction: 'credit', counterparty: 'Bank', category: 'Zinsen' });

    expect(await detectTransfers(USER)).toBe(2);
    const res = await api().get('/api/flows');
    expect(res.body.saved.accounts).toBe(500);
    expect(res.body.accounts[0]).toMatchObject({ in: 500, out: 0, ext_in: 12 });
    // Sparen ist keine Ausgabe
    expect(res.body.expenses).toBe(0);
  });

  it('paart nicht, wenn die genannte IBAN zu einem fremden Konto gehört', async () => {
    const giro = await seedAccount({ name: 'Giro', iban: 'DE09000000000000000001' });
    const miete = await seedAccount({ name: 'Mietkonto', iban: 'DE52000000000000000003', account_type: 'rental' });
    await seedTransaction(giro.id, { bu_date: '2025-01-02', amount: 700, counterparty: 'Handwerker', counterparty_iban: 'DE84000000000000000009' });
    await seedTransaction(miete.id, { bu_date: '2025-01-03', amount: 700, direction: 'credit', counterparty: 'Mieter' });
    expect(await detectTransfers(USER)).toBe(0);
  });

  it('ordnet das Gegenstück zu, wenn nur eine Seite das andere Konto nennt', async () => {
    const giro = await seedAccount({ name: 'Giro', iban: 'DE09000000000000000001' });
    const haus = await seedAccount({ name: 'Haushaltskonto', iban: 'DE25000000000000000004' });
    const miete = await seedAccount({ name: 'Mietkonto', iban: 'DE52000000000000000003', account_type: 'rental' });
    // Abgang nennt die IBAN des Haushaltskontos, der Zugang dort nur einen Namen
    await seedTransaction(giro.id, { bu_date: '2025-01-02', amount: 1500, counterparty: 'Haushalt', counterparty_iban: 'DE25000000000000000004' });
    const zuschuss = await seedTransaction(haus.id, { bu_date: '2025-01-02', amount: 1500, direction: 'credit', counterparty: 'Sascha' });
    // gleich hohe Einzahlung von jemand anderem bleibt außen vor
    const fremd = await seedTransaction(haus.id, { bu_date: '2025-01-03', amount: 1500, direction: 'credit', counterparty: 'Julia' });
    // Zugang nennt die IBAN des Girokontos, der Abgang eine IBAN, die beim Mietkonto nicht hinterlegt ist:
    // Die IBAN entscheidet, der Abgang bleibt offen, bis sie in der Erkennung des Mietkontos steht
    const anMiete = await seedTransaction(giro.id, { bu_date: '2025-01-10', amount: 400, counterparty: 'Ich', counterparty_iban: 'DE95000000000000000005' });
    await seedTransaction(miete.id, { bu_date: '2025-01-13', amount: 400, direction: 'credit', counterparty: 'Ich', counterparty_iban: 'DE09000000000000000001' });
    // Miete in gleicher Höhe von einem Fremden
    const mieter = await seedTransaction(miete.id, { bu_date: '2025-01-10', amount: 400, direction: 'credit', counterparty: 'Mieter', counterparty_iban: 'DE84000000000000000009' });

    expect(await detectTransfers(USER)).toBe(3);
    const link = async (id: number) => (await prisma.transaction.findUniqueOrThrow({ where: { id } })).transfer_account_id;
    expect(await link(zuschuss.id)).toBe(giro.id);
    expect(await link(fremd.id)).toBeNull();
    expect(await link(anMiete.id)).toBeNull();
    expect(await link(mieter.id)).toBeNull();
    await api().patch(`/api/accounts/${miete.id}`).send({ match_rules: { ibans: ['DE95000000000000000005'] } });
    expect(await link(anMiete.id)).toBe(miete.id);
    expect(await link(mieter.id)).toBeNull();

    // Ein zweiter Lauf findet nichts Neues: Das Paar ist vollständig, die fremde Einzahlung bleibt frei
    expect(await detectTransfers(USER)).toBe(0);
    expect(await link(fremd.id)).toBeNull();
  });

  it('hebt die Umbuchung auf, wenn der Nutzer eine Kategorie setzt und kein Gegenkonto dranhängt', async () => {
    const haus = await seedAccount({ name: 'Haushaltskonto', iban: 'DE25000000000000000004' });
    const spar = await seedAccount({ name: 'Sparkonto', iban: 'DE79000000000000000002', account_type: 'savings' });
    const mark = (id: number, extra = {}) => prisma.transaction.update({ where: { id }, data: { is_transfer: true, ...extra } });
    const state = async (id: number) => {
      const t = await prisma.transaction.findUniqueOrThrow({ where: { id } });
      return { is_transfer: t.is_transfer, transfer_account_id: t.transfer_account_id, transfer_locked: t.transfer_locked, category: t.category };
    };
    const seedIn = (day: string) => seedTransaction(haus.id, { bu_date: day, amount: 1000, direction: 'credit', counterparty: 'Julia' });
    const [einzeln, sammel, bleibt, verknuepft, bestand] = await Promise.all(['2025-01-01', '2025-02-01', '2025-03-01', '2025-04-01', '2025-05-01'].map(seedIn));
    for (const t of [einzeln, sammel, bleibt, bestand]) await mark(t.id);
    await mark(verknuepft.id, { transfer_account_id: spar.id });

    // Einzeln
    const res = await api().patch(`/api/transactions/${einzeln.id}`).send({ category: 'Einzahlungen Julia' });
    expect(res.body).toMatchObject({ category: 'Einzahlungen Julia', is_transfer: false, transfer_locked: true });

    // Sammelaktion: die verknüpfte Buchung behält ihr Gegenkonto, Rückgängig stellt alles wieder her
    const bulk = await api().post('/api/transactions/bulk').send({ ids: [sammel.id, verknuepft.id], category: 'Einzahlungen Julia' });
    expect(await state(sammel.id)).toMatchObject({ is_transfer: false, transfer_locked: true });
    expect(await state(verknuepft.id)).toMatchObject({ is_transfer: true, transfer_account_id: spar.id });
    await api().post('/api/transactions/restore').send({ items: bulk.body.previous });
    expect(await state(sammel.id)).toMatchObject({ is_transfer: true, transfer_locked: false, category: 'Sonstiges' });

    // Bestand: schon umkategorisiert, Markierung hängt noch
    await prisma.transaction.update({ where: { id: bestand.id }, data: { category: 'Einzahlungen Julia', category_source: 'user', category_locked: true } });
    expect(await releaseRecategorizedTransfers(USER)).toBe(1);
    expect(await state(bestand.id)).toMatchObject({ is_transfer: false, transfer_locked: true });
    // Ohne Kategorie vom Nutzer bleibt die Markierung
    expect(await state(sammel.id)).toMatchObject({ is_transfer: true });
    expect(await state(bleibt.id)).toMatchObject({ is_transfer: true, transfer_locked: false });
  });

  it('nimmt die Gegenbuchung mit, wenn eine verknüpfte Umbuchung aufgehoben wird', async () => {
    const giro = await seedAccount({ name: 'Giro', iban: 'DE09000000000000000001' });
    const spar = await seedAccount({ name: 'Sparkonto', iban: 'DE79000000000000000002', account_type: 'savings' });
    const ab = await seedTransaction(giro.id, { bu_date: '2025-01-02', amount: 500, counterparty: 'Ich' });
    const zu = await seedTransaction(spar.id, { bu_date: '2025-01-03', amount: 500, direction: 'credit', counterparty: 'Ich' });
    const get = (id: number) => prisma.transaction.findUniqueOrThrow({ where: { id } });
    expect(await detectTransfers(USER)).toBe(2);

    // Einzeln: beide Seiten sind danach normale Buchungen und bleiben es
    await api().patch(`/api/transactions/${ab.id}`).send({ is_transfer: false });
    expect(await get(zu.id)).toMatchObject({ is_transfer: false, transfer_account_id: null, transfer_locked: true });
    expect(await detectTransfers(USER)).toBe(0);
    expect((await api().get('/api/flows')).body.saved.accounts).toBe(0);

    // Sammelaktion mit Rückgängig: beide Seiten kommen zurück
    await prisma.transaction.updateMany({ data: { transfer_locked: false } });
    expect(await detectTransfers(USER)).toBe(2);
    const bulk = await api().post('/api/transactions/bulk').send({ ids: [ab.id], is_transfer: false });
    expect(bulk.body.previous).toHaveLength(2);
    expect(await get(zu.id)).toMatchObject({ is_transfer: false, transfer_account_id: null });
    await api().post('/api/transactions/restore').send({ items: bulk.body.previous });
    expect(await get(ab.id)).toMatchObject({ is_transfer: true, transfer_account_id: spar.id });
    expect(await get(zu.id)).toMatchObject({ is_transfer: true, transfer_account_id: giro.id, transfer_locked: false });
  });

  it('stellt bei „Rückgängig“ kein fremdes oder gelöschtes Gegenkonto wieder her', async () => {
    const giro = await seedAccount({ name: 'Giro', iban: 'DE09000000000000000001' });
    const tx = await seedTransaction(giro.id, { amount: 500 });
    const item = { id: tx.id, category: 'Sonstiges', category_source: null, category_locked: false, is_transfer: true, transfer_account_id: 999999, transfer_locked: false };
    await api().post('/api/transactions/restore').send({ items: [item] });
    expect(await prisma.transaction.findUniqueOrThrow({ where: { id: tx.id } })).toMatchObject({ is_transfer: true, transfer_account_id: null });
  });

  it('trifft bei einer leeren oder unbekannten Kontogruppe nichts', async () => {
    const giro = await seedAccount({ name: 'Giro' });
    await seedTransaction(giro.id, { amount: 50 });
    const group = await prisma.accountGroup.create({ data: { name: 'Leer', userId: USER } });
    for (const gid of [group.id, 'quatsch']) {
      expect((await api().get(`/api/transactions/page?group_id=${gid}`)).body.total).toBe(0);
    }
    const bulk = await api().post('/api/transactions/bulk').send({ filter: { group_id: String(group.id) }, category: 'Falsch' });
    expect(bulk.body.updated).toBe(0);
  });

  it('lässt vom Nutzer festgelegte Buchungen in Ruhe', async () => {
    const giro = await seedGiro();
    const { body: acc } = await api().post('/api/accounts').send({ name: 'Tagesgeld', iban: TAGESGELD });
    const refund = await prisma.transaction.findFirstOrThrow({ where: { account_id: giro.id, direction: 'credit', amount: 300 } });

    // „Keine Umbuchung“ bleibt auch nach erneuter Erkennung
    await api().patch(`/api/transactions/${refund.id}`).send({ is_transfer: false });
    await detectTransfers(USER);
    expect(await prisma.transaction.findUniqueOrThrow({ where: { id: refund.id } })).toMatchObject({ is_transfer: false, transfer_account_id: null, transfer_locked: true });

    // Gegenkonto von Hand setzen
    const food = await prisma.transaction.findFirstOrThrow({ where: { account_id: giro.id, category: 'Lebensmittel' } });
    const res = await api().patch(`/api/transactions/${food.id}`).send({ transfer_account_id: acc.id });
    expect(res.body).toMatchObject({ is_transfer: true, transfer_account_id: acc.id, transfer_locked: true });
    expect((await api().patch(`/api/transactions/${food.id}`).send({ transfer_account_id: giro.id })).status).toBe(400);
  });
});

describe('Von Hand markierte Umbuchungen', () => {
  const GIRO = 'DE09000000000000000001';
  const SPAR = 'DE79000000000000000002';
  const get = (id: number) => prisma.transaction.findUniqueOrThrow({ where: { id } });

  it('ordnet beim Markieren gleich das passende eigene Konto zu, einzeln und in der Sammelaktion', async () => {
    const giro = await seedAccount({ name: 'Giro', iban: GIRO });
    const spar = await seedAccount({ name: 'Sparkonto', iban: SPAR, account_type: 'savings' });
    const a = await seedTransaction(giro.id, { bu_date: '2025-01-02', amount: 500, counterparty: 'Ich', counterparty_iban: SPAR });
    const b = await seedTransaction(giro.id, { bu_date: '2025-02-02', amount: 500, counterparty: 'Ich', counterparty_iban: SPAR });
    const fremd = await seedTransaction(giro.id, { bu_date: '2025-02-03', amount: 70, counterparty: 'Vermieter', counterparty_iban: 'DE84000000000000000009' });
    // Wie nach „Keine Umbuchung“: gesperrt, die Erkennung lässt sie in Ruhe
    await prisma.transaction.updateMany({ data: { transfer_locked: true } });

    const one = await api().patch(`/api/transactions/${a.id}`).send({ is_transfer: true });
    expect(one.body).toMatchObject({ is_transfer: true, transfer_account_id: spar.id });

    const bulk = await api().post('/api/transactions/bulk').send({ ids: [b.id, fremd.id, 'x'], is_transfer: true });
    expect(bulk.status).toBe(200);
    expect(await get(b.id)).toMatchObject({ is_transfer: true, transfer_account_id: spar.id });
    expect(await get(fremd.id)).toMatchObject({ is_transfer: true, transfer_account_id: null });
    expect((await api().get('/api/flows?year=2025')).body.saved.accounts).toBe(1000);

    await api().post('/api/transactions/restore').send({ items: bulk.body.previous });
    expect(await get(b.id)).toMatchObject({ is_transfer: false, transfer_account_id: null });
  });

  it('verknüpft die freigegebene Gegenbuchung wieder, wenn die Umbuchung erneut markiert wird', async () => {
    const giro = await seedAccount({ name: 'Giro', iban: GIRO });
    const spar = await seedAccount({ name: 'Sparkonto', iban: SPAR, account_type: 'savings' });
    const ab = await seedTransaction(giro.id, { bu_date: '2025-01-02', amount: 500, counterparty: 'Ich', counterparty_iban: SPAR });
    const zu = await seedTransaction(spar.id, { bu_date: '2025-01-03', amount: 500, direction: 'credit', counterparty: 'Ich' });
    expect(await detectTransfers(USER)).toBe(2);

    await api().patch(`/api/transactions/${ab.id}`).send({ is_transfer: false });
    expect(await get(zu.id)).toMatchObject({ is_transfer: false, transfer_locked: true });

    await api().patch(`/api/transactions/${ab.id}`).send({ is_transfer: true });
    expect(await get(ab.id)).toMatchObject({ is_transfer: true, transfer_account_id: spar.id });
    expect(await get(zu.id)).toMatchObject({ is_transfer: true, transfer_account_id: giro.id, transfer_locked: false });
    // Einmal gespart, nicht zusätzlich als Einnahme des Sparkontos
    const flows = (await api().get('/api/flows?year=2025')).body;
    expect(flows.saved.accounts).toBe(500);
    expect(flows.income).toBe(0);
  });

  it('nimmt auch eine von Hand verknüpfte Gegenbuchung mit, wenn die Umbuchung aufgehoben wird', async () => {
    const giro = await seedAccount({ name: 'Giro', iban: GIRO });
    const spar = await seedAccount({ name: 'Sparkonto', iban: SPAR, account_type: 'savings' });
    const ab = await seedTransaction(giro.id, { bu_date: '2025-01-02', amount: 500, counterparty: 'Ich' });
    const zu = await seedTransaction(spar.id, { bu_date: '2025-01-03', amount: 500, direction: 'credit', counterparty: 'Ich' });
    await api().patch(`/api/transactions/${ab.id}`).send({ transfer_account_id: spar.id });
    await api().patch(`/api/transactions/${zu.id}`).send({ transfer_account_id: giro.id });
    expect(await get(zu.id)).toMatchObject({ is_transfer: true, transfer_locked: true });

    await api().patch(`/api/transactions/${ab.id}`).send({ is_transfer: false });
    expect(await get(zu.id)).toMatchObject({ is_transfer: false, transfer_account_id: null });
  });

  it('hält eine zugeordnete Umbuchung fest und stellt bei „Rückgängig“ nur Gültiges wieder her', async () => {
    const giro = await seedAccount({ name: 'Giro', iban: GIRO });
    const spar = await seedAccount({ name: 'Sparkonto', iban: SPAR, account_type: 'savings' });
    const tx = await seedTransaction(giro.id, { amount: 500, counterparty: 'Depotbank' });
    await api().patch(`/api/transactions/${tx.id}`).send({ is_transfer: true });
    const { body } = await api().get('/api/flows/candidates');
    await api().post('/api/flows/candidates/assign').send({ key: body.items[0].key, account_id: spar.id });
    expect(await get(tx.id)).toMatchObject({ transfer_account_id: spar.id, transfer_locked: true });

    // Das eigene Konto ist kein Gegenkonto, eine erfundene Herkunft wird nicht übernommen
    const item = { id: tx.id, category: 'Sonstiges', category_source: 'hacker', category_locked: false, is_transfer: true, transfer_account_id: giro.id, transfer_locked: false };
    await api().post('/api/transactions/restore').send({ items: [item] });
    expect(await get(tx.id)).toMatchObject({ is_transfer: true, transfer_account_id: null, category_source: null });
  });

  it('lehnt unbekannte Kontotypen ab', async () => {
    const giro = await seedAccount({ name: 'Giro', iban: GIRO });
    expect((await api().patch(`/api/accounts/${giro.id}`).send({ account_type: 'quatsch' })).status).toBe(400);
    expect((await api().post('/api/account-groups').send({ name: 'G', accountIds: [giro.id], account_type: 'quatsch' })).status).toBe(400);
    const group = await prisma.accountGroup.create({ data: { name: 'Leer', userId: USER } });
    expect((await api().patch(`/api/account-groups/${group.id}`).send({ account_type: 'quatsch' })).status).toBe(400);
    expect((await get_account(giro.id)).account_type).toBe('checking');
  });
});

const get_account = (id: number) => prisma.bankAccount.findUniqueOrThrow({ where: { id } });

describe('Zonen in den übrigen Auswertungen', () => {
  it('blendet Mietkonten standardmäßig aus und zeigt Sparen im Verlauf netto', async () => {
    await seedGiro();
    const miete = await seedAccount({ name: 'Mietkonto', iban: 'DE52000000000000000003', account_type: 'rental' });
    await seedTransaction(miete.id, { bu_date: '2025-02-01', amount: 900, direction: 'credit', counterparty: 'Mieter', category: 'Miete' });

    const before = await api().get('/api/insights/trend?months=3');
    // ohne Konto sind die Überweisungen gewöhnliche Ausgaben
    expect(before.body.totals.map((t: any) => t.savings)).toEqual([0, 0, 0]);

    await api().post('/api/accounts').send({ name: 'Tagesgeld', iban: TAGESGELD });
    const after = await api().get('/api/insights/trend?months=3');
    expect(after.body.totals.map((t: any) => t.savings)).toEqual([500, 500, 200]);
    expect(after.body.totals.map((t: any) => t.income)).toEqual([3000, 3000, 3000]);

    const monthly = await api().get('/api/analysis/monthly');
    expect(monthly.body.find((m: any) => m.month === '2025-02').income).toBe(3000);
    const all = await api().get('/api/analysis/monthly?include_savings=true');
    expect(all.body.find((m: any) => m.month === '2025-02').income).toBe(3900);
  });

  it('führt Konten ohne Auszüge im Saldoverlauf', async () => {
    await seedGiro();
    await api().post('/api/accounts').send({ name: 'Tagesgeld', iban: TAGESGELD, anchor_balance: 10000, anchor_date: '2024-12-31' });
    const res = await api().get('/api/insights/balance');
    expect(res.body.accounts).toContain('Tagesgeld');
    const byMonth = Object.fromEntries(res.body.series.map((s: any) => [s.month, s.accounts.Tagesgeld]));
    expect(byMonth).toMatchObject({ '2024-12': 10000, '2025-01': 10500, '2025-02': 11000, '2025-03': 11200 });
  });
});

describe('Vorschläge für eigene Konten', () => {
  it('gruppiert Umbuchungen ohne Gegenkonto nach Empfänger', async () => {
    await seedGiro();
    await prisma.transaction.updateMany({ where: { category: 'Sparen' }, data: { is_transfer: true } });
    const res = await api().get('/api/flows/candidates');
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({ name: 'Max Muster', iban: TAGESGELD, count: 4, out: 1500, in: 300, first_date: '2025-01-02', last_date: '2025-03-20' });

    await api().post('/api/accounts').send({ name: 'Tagesgeld', iban: TAGESGELD });
    expect((await api().get('/api/flows/candidates')).body.items).toHaveLength(0);
  });

  it('liefert die letzten Buchungen mit und lässt Vorschläge ausblenden und zurückholen', async () => {
    await seedGiro();
    await prisma.transaction.updateMany({ where: { category: 'Sparen' }, data: { is_transfer: true } });
    const first = (await api().get('/api/flows/candidates')).body;
    expect(first.items[0].recent).toHaveLength(4);
    expect(first.items[0].recent[0]).toMatchObject({ date: '2025-03-20', amount: 300, direction: 'credit', account: 'Giro', category: 'Sparen' });
    const key = first.items[0].key;

    expect((await api().post('/api/flows/candidates/ignore').send({ key: 'quatsch' })).status).toBe(400);
    await api().post('/api/flows/candidates/ignore').send({ key, name: 'Max Muster' });
    await api().post('/api/flows/candidates/ignore').send({ key, name: 'Max Muster' });
    const hidden = (await api().get('/api/flows/candidates')).body;
    expect(hidden.items).toHaveLength(0);
    expect(hidden.ignored).toEqual([{ key, name: 'Max Muster' }]);

    await api().post('/api/flows/candidates/ignore').send({ key, ignored: false });
    const back = (await api().get('/api/flows/candidates')).body;
    expect(back.items).toHaveLength(1);
    expect(back.ignored).toEqual([]);
  });

  it('macht aus einem Vorschlag wieder normale Buchungen oder ordnet ihn einem vorhandenen Konto zu', async () => {
    const giro = await seedGiro();
    await prisma.transaction.updateMany({ where: { category: 'Sparen' }, data: { is_transfer: true } });
    const key = (await api().get('/api/flows/candidates')).body.items[0].key;

    // Zuordnen: Buchungen bekommen das Konto, die IBAN steht danach in dessen Erkennung
    const depot = await seedAccount({ name: 'Depot', iban: 'DE68000000000000000006', account_type: 'investment' });
    expect((await api().post('/api/flows/candidates/assign').send({ key, account_id: 999999 })).status).toBe(404);
    expect((await api().post('/api/flows/candidates/assign').send({ key, account_id: depot.id })).body.linked).toBe(4);
    expect(await prisma.transaction.count({ where: { account_id: giro.id, transfer_account_id: depot.id } })).toBe(4);
    expect((await prisma.bankAccount.findUniqueOrThrow({ where: { id: depot.id } })).match_rules).toContain(TAGESGELD);
    expect((await api().get('/api/flows/candidates')).body.items).toHaveLength(0);

    // Keine Umbuchung: zählt wieder als Ausgabe und bleibt es
    await prisma.bankAccount.update({ where: { id: depot.id }, data: { match_rules: null } });
    await prisma.transaction.updateMany({ where: { category: 'Sparen' }, data: { transfer_account_id: null } });
    expect((await api().post('/api/flows/candidates/release').send({ key })).body.released).toBe(4);
    expect(await prisma.transaction.count({ where: { is_transfer: true } })).toBe(0);
    expect(await detectTransfers(USER)).toBe(0);
    expect((await api().get('/api/transactions/page?transfer=open')).body.total).toBe(0);
  });
});
