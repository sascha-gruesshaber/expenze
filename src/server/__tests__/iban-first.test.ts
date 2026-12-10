import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { createTestApp, api, cleanDatabase, fakeIban, seedAccount, seedCategory, seedRule, seedTransaction, USER } from './helpers.js';
import { prisma } from '../prisma.js';
import { isCreditorId, isDateAsNumber, isIban, nameTokens, splitIbanField } from '../util.js';
import { categorizeWithRulesDetailed, ruleMatches, type DbCategoryRule } from '../parsers/types.js';
import { detectTransfers } from '../flows.js';

// KI-Antwort je Gruppe: „Depotbank“ → neue Spar-Kategorie, Einnahmen → Nebeneinkünfte, sonst Versicherungen
vi.mock('../aiProvider.js', async (orig) => {
  const actual = await orig<typeof import('../aiProvider.js')>();
  return {
    ...actual,
    aiJson: vi.fn(async (_userId: string, prompt: string) => {
      const m = prompt.match(/Zu kategorisierende Empfängergruppen:\n([\s\S]*?)\n\nHinweise/);
      const entries = JSON.parse(m![1]);
      return {
        results: entries.map((e: any) => ({
          index: e.index,
          category: e.empfaenger === 'Depotbank' ? 'Sparen & Geldanlage' : e.richtung === 'Einnahme' ? 'Nebeneinkünfte' : 'Versicherungen',
          confidence: 'high',
          reason: 'Test',
        })),
      };
    }),
  };
});

// Erfundene Kennungen mit gültiger Prüfziffer
const GIRO = fakeIban(1);
const FREMD = fakeIban(9);
const CREDITOR = 'DE98ZZZ09999999999';
const CREDITOR_2 = 'DE09ZZZ00000000001';
const REFERENCE = 'A1B2C3D4E5F60718';

beforeAll(async () => { await createTestApp(); });
beforeEach(async () => { await cleanDatabase(); });

const tx = (id: number) => prisma.transaction.findUniqueOrThrow({ where: { id } });

async function refreshSuggestions() {
  const { refreshSuggestions: refresh } = await import('../categorySuggestions.js');
  await refresh(USER);
  return (await api().get('/api/suggestions')).body;
}

describe('IBAN und Gläubiger-ID', () => {
  it('unterscheidet IBAN, Gläubiger-ID und Referenz an der Prüfziffer', () => {
    expect(isIban(GIRO)).toBe(true);
    expect(isIban('de09 0000 0000 0000 0000 01')).toBe(true);
    expect(isIban('DE00000000000000000001')).toBe(false);
    expect(isIban(REFERENCE)).toBe(false);
    expect(isIban(CREDITOR)).toBe(false);
    expect(isCreditorId(CREDITOR)).toBe(true);
    expect(isCreditorId(CREDITOR_2)).toBe(true);
    expect(isCreditorId('DE97ZZZ09999999999')).toBe(false);
    expect(isCreditorId(GIRO)).toBe(false);
  });

  it('lässt im IBAN-Feld nur eine IBAN und verwirft das Datum als Kontostand', async () => {
    expect(splitIbanField(GIRO, null)).toEqual({ counterparty_iban: GIRO, creditor_id: null });
    expect(splitIbanField(CREDITOR, null)).toEqual({ counterparty_iban: null, creditor_id: CREDITOR });
    expect(splitIbanField(CREDITOR, CREDITOR_2)).toEqual({ counterparty_iban: null, creditor_id: CREDITOR_2 });
    expect(splitIbanField(REFERENCE, null)).toEqual({ counterparty_iban: null, creditor_id: null });
    expect(isDateAsNumber(23032026, '2026-03-23')).toBe(true);
    expect(isDateAsNumber(1042026, null, '2026-04-01')).toBe(true);
    expect(isDateAsNumber(20260323, '2026-03-23')).toBe(true);
    expect(isDateAsNumber(23032026, '2026-03-24')).toBe(false);
    expect(isDateAsNumber(1234.56, '2026-03-23')).toBe(false);
    expect(isDateAsNumber(2303, '2026-03-23')).toBe(false);

    const { cleanParsedFields } = await import('../importManager.js');
    const rows = [
      { counterparty_iban: CREDITOR, creditor_id: null, balance_after: 23032026, bu_date: '2026-03-23', value_date: null },
      { counterparty_iban: FREMD, creditor_id: null, balance_after: 1500.2, bu_date: '2026-03-23', value_date: null },
    ] as any[];
    expect(cleanParsedFields(rows)).toBe(1);
    expect(rows[0]).toMatchObject({ counterparty_iban: null, creditor_id: CREDITOR, balance_after: null });
    expect(rows[1]).toMatchObject({ counterparty_iban: FREMD, balance_after: 1500.2 });
  });

  it('vergleicht Namen ohne Schreibweise und Reihenfolge', () => {
    expect(nameTokens('ERIKA MUELLER-MUSTER')).toEqual(nameTokens('Müller-Muster, Erika'));
    expect(nameTokens('Erika Muster')).not.toEqual(nameTokens('Erika Muster GmbH'));
  });

  it('räumt den Bestand einmalig auf: Gläubiger-IDs aus dem IBAN-Feld, Datum als Kontostand, Regeln', async () => {
    const { migrateToIbanFirst } = await import('../cleanup.js');
    const acc = await seedAccount();
    const lastschrift = await seedTransaction(acc.id, { counterparty_iban: CREDITOR });
    const karte = await seedTransaction(acc.id, { counterparty_iban: REFERENCE });
    const echt = await seedTransaction(acc.id, { counterparty_iban: FREMD, bu_date: '2026-03-23' });
    await prisma.transaction.update({ where: { id: echt.id }, data: { balance_after: 23032026 } });
    const rule = await seedRule({ pattern: CREDITOR, match_field: 'counterparty_iban', match_type: 'keyword' });

    const first = await migrateToIbanFirst(USER);
    expect(first?.fields).toEqual({ ibans: 2, creditorIds: 1, balances: 1, rules: 1 });
    expect(await tx(lastschrift.id)).toMatchObject({ counterparty_iban: null, creditor_id: CREDITOR });
    expect(await tx(karte.id)).toMatchObject({ counterparty_iban: null, creditor_id: null });
    expect(await tx(echt.id)).toMatchObject({ counterparty_iban: FREMD, balance_after: null });
    expect((await prisma.categoryRule.findUniqueOrThrow({ where: { id: rule.id } })).match_field).toBe('creditor_id');
    expect(await migrateToIbanFirst(USER)).toBeNull();
  });

  it('nimmt für Konten nur gültige IBANs an', async () => {
    const bad = await api().post('/api/accounts').send({ name: 'Tagesgeld', iban: 'DE00000000000000000002' });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toContain('keine gültige IBAN');
    const badRule = await api().post('/api/accounts').send({ name: 'Tagesgeld', match_rules: { ibans: [REFERENCE] } });
    expect(badRule.status).toBe(400);
    // Was ein Import so gespeichert hat, lässt sich weiter speichern
    const old = await seedAccount({ iban: 'DE00000000000000000003' });
    expect((await api().patch(`/api/accounts/${old.id}`).send({ iban: 'DE00 0000 0000 0000 0000 03', name: 'Alt' })).status).toBe(200);
  });
});

describe('Regeln mit Richtung und Wortgrenzen', () => {
  it('trifft kurze Stichwörter nur als ganzes Wort und beachtet die Richtung', () => {
    const kw = (pattern: string, counterparty: string) => ruleMatches({ pattern, match_field: 'counterparty', match_type: 'keyword' }, { description: '', counterparty });
    expect(kw('OBI', 'OBI Markt Musterstadt')).toBe(true);
    expect(kw('OBI', 'Immobilienverwaltung Muster')).toBe(false);
    expect(kw('WEG', 'WEG Musterstr. 5')).toBe(true);
    expect(kw('WEG', 'Wegebau Muster')).toBe(false);
    expect(kw('amazon', 'AMAZON PAYMENTS')).toBe(true);

    const income = { pattern: 'Erika Muster', match_field: 'counterparty', match_type: 'exact', direction: 'credit' };
    expect(ruleMatches(income, { description: '', counterparty: 'ERIKA  MUSTER', direction: 'credit' })).toBe(true);
    expect(ruleMatches(income, { description: '', counterparty: 'Erika Muster', direction: 'debit' })).toBe(false);
    // Ohne bekannte Richtung greift eine Regel mit Richtung nicht
    expect(ruleMatches(income, { description: '', counterparty: 'Erika Muster' })).toBe(false);
  });

  it('ordnet mit den Standardregeln nichts mehr über Buchungsart oder Wortteile zu', async () => {
    const { seedDefaultCategoriesForUser } = await import('../seedCategories.js');
    await seedDefaultCategoriesForUser(USER);
    const rules = await prisma.categoryRule.findMany({ where: { userId: USER } }) as unknown as DbCategoryRule[];
    const cat = (description: string, counterparty: string, direction: string) => categorizeWithRulesDetailed(description, counterparty, rules, { direction }).category;
    expect(cat('Bescheid Grunderwerbsteuer Immobilie', 'Notar Muster', 'debit')).toBe('Sonstiges');
    expect(cat('Einkauf', 'OBI Markt', 'debit')).toBe('Garten & Haus');
    expect(cat('GUTSCHRIFT Haushaltsgeld', 'Erika Muster', 'credit')).toBe('Sonstiges');
    expect(cat('Miete Januar', 'Mieter Muster', 'credit')).toBe('Mieteinnahmen');
    expect(cat('Miete Januar', 'Vermieter Muster', 'debit')).toBe('Wohnen & Miete');
    expect(cat('Kontoentgelt', 'Musterbank', 'debit')).toBe('Bankgebühren');
    expect(cat('Lohn 05/2026', 'Muster GmbH', 'credit')).toBe('Gehalt & Lohn');
    expect(cat('Abschlag', 'LEW Verteilnetz', 'credit')).not.toBe('Energie & Nebenkosten');
  });

  it('stellt alte Standardregeln um und lässt geänderte in Ruhe', async () => {
    const { seedDefaultCategoriesForUser } = await import('../seedCategories.js');
    const { setSetting } = await import('../settings.js');
    for (const name of ['Garten & Haus', 'Nebeneinkünfte', 'Gehalt & Lohn', 'Sonstiges']) await seedCategory(name, { is_default: true });
    const oldRule = (category: string, pattern: string) => prisma.categoryRule.create({
      data: { category, pattern, match_field: 'both', match_type: 'regex', priority: 1010, is_default: true, userId: USER, created_at: new Date().toISOString() },
    });
    const garten = await oldRule('Garten & Haus', 'OBI|HORNBACH|BAUHAUS|TOOM|BAYWA|Gartencenter|DEHNER|Baumarkt|HAGEBAU');
    const gutschrift = await oldRule('Nebeneinkünfte', 'Rückerstattung|Erstattung|Gutschrift|Rückvergütung');
    const eigen = await oldRule('Gehalt & Lohn', 'GEHALT|LOHN|Bezüge|Entgelt|Muster GmbH');
    await setSetting(USER, 'seeded_defaults', JSON.stringify({ categories: [], rules: [garten.pattern, gutschrift.pattern, 'GEHALT|LOHN|Bezüge|Entgelt'], migrated: true }));

    await seedDefaultCategoriesForUser(USER);
    const after = await prisma.categoryRule.findUniqueOrThrow({ where: { id: garten.id } });
    expect(after.pattern).toContain('HORNBACH');
    expect(ruleMatches(after, { description: 'Immobilie', counterparty: '', direction: 'debit' })).toBe(false);
    expect(ruleMatches(after, { description: '', counterparty: 'OBI Markt', direction: 'debit' })).toBe(true);
    expect(await prisma.categoryRule.count({ where: { id: gutschrift.id } })).toBe(0);
    expect((await prisma.categoryRule.findUniqueOrThrow({ where: { id: eigen.id } })).pattern).toBe('GEHALT|LOHN|Bezüge|Entgelt|Muster GmbH');
    // Die entfallene Regel kommt beim nächsten Start nicht als „neue Standardregel“ zurück
    await seedDefaultCategoriesForUser(USER);
    expect(await prisma.categoryRule.count({ where: { userId: USER, category: 'Nebeneinkünfte' } })).toBe(0);
  });

  it('speichert die Richtung einer Regel und zeigt sie in der Vorschau', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, { counterparty: 'Erika Muster', direction: 'credit', amount: 300 });
    await seedTransaction(acc.id, { counterparty: 'Erika Muster', direction: 'debit', amount: 20 });
    const preview = await api().post('/api/category-rules/preview').send({ pattern: 'Erika Muster', match_field: 'counterparty', match_type: 'exact', direction: 'credit' });
    expect(preview.body.matches).toBe(1);

    const created = await api().post('/api/category-rules').send({ category: 'Beitrag', pattern: 'Erika Muster', match_field: 'counterparty', match_type: 'exact', direction: 'credit' });
    expect(created.body.direction).toBe('credit');
    expect((await api().post('/api/category-rules').send({ category: 'Beitrag', pattern: 'X', direction: 'beides' })).status).toBe(400);
    const cleared = await api().patch(`/api/category-rules/${created.body.id}`).send({ direction: null });
    expect(cleared.body.direction).toBeNull();
  });
});

describe('Umbuchungen: Die IBAN entscheidet', () => {
  it('nimmt den Namen nur, wenn die Buchung keine IBAN nennt', async () => {
    const giro = await seedAccount({ name: 'Giro', iban: GIRO });
    const ohneIban = await seedTransaction(giro.id, { amount: 500, counterparty: 'Musterbank AG' });
    const andereIban = await seedTransaction(giro.id, { amount: 300, counterparty: 'Musterbank AG', counterparty_iban: FREMD });
    const referenz = await seedTransaction(giro.id, { amount: 200, counterparty: 'Musterbank AG', counterparty_iban: REFERENCE });
    const depot = await api().post('/api/accounts').send({ name: 'Depot', account_type: 'investment', match_rules: { names: ['Musterbank AG'] } });

    expect(depot.body.linked).toBe(2);
    expect((await tx(ohneIban.id)).transfer_account_id).toBe(depot.body.id);
    expect((await tx(referenz.id)).transfer_account_id).toBe(depot.body.id);
    expect(await tx(andereIban.id)).toMatchObject({ is_transfer: false, transfer_account_id: null });

    // Steht die IBAN in der Erkennung, gehört auch diese Buchung dazu
    await api().patch(`/api/accounts/${depot.body.id}`).send({ match_rules: { names: ['Musterbank AG'], ibans: [FREMD] } });
    expect((await tx(andereIban.id)).transfer_account_id).toBe(depot.body.id);
  });

  it('paart keine Kartenzahlung, wohl aber eine Überweisung mit Referenz im IBAN-Feld', async () => {
    const giro = await seedAccount({ name: 'Giro', iban: GIRO });
    const haus = await seedAccount({ name: 'Haushaltskonto', iban: fakeIban(4) });
    const karte = await seedTransaction(giro.id, { bu_date: '2025-01-02', amount: 80, counterparty: 'Tankstelle', type: 'Kartenzahlung' });
    const einzahlung = await seedTransaction(haus.id, { bu_date: '2025-01-02', amount: 80, direction: 'credit', counterparty: 'Erika Muster' });
    const ab = await seedTransaction(giro.id, { bu_date: '2025-01-05', amount: 250, counterparty: 'Ich', counterparty_iban: REFERENCE });
    const zu = await seedTransaction(haus.id, { bu_date: '2025-01-06', amount: 250, direction: 'credit', counterparty: 'Ich' });

    expect(await detectTransfers(USER)).toBe(2);
    expect((await tx(karte.id)).is_transfer).toBe(false);
    expect((await tx(einzahlung.id)).is_transfer).toBe(false);
    expect((await tx(ab.id)).transfer_account_id).toBe(haus.id);
    expect((await tx(zu.id)).transfer_account_id).toBe(giro.id);
  });
});

describe('Eigene Konten sind keine Kategorie', () => {
  it('schlägt Überweisungen auf den eigenen Namen als eigenes Konto vor, nicht als Kategorie', async () => {
    await seedCategory('Versicherungen');
    const giro = await seedAccount({ name: 'Giro', iban: GIRO });
    await prisma.bankAccount.update({ where: { id: giro.id }, data: { holder: 'Erika Muster' } });
    const tagesgeld = fakeIban(7);
    const a = await seedTransaction(giro.id, { bu_date: '2025-01-15', amount: 1000, counterparty: 'ERIKA MUSTER', counterparty_iban: tagesgeld });
    const b = await seedTransaction(giro.id, { bu_date: '2025-02-15', amount: 1000, counterparty: 'Muster, Erika', counterparty_iban: tagesgeld });
    const fremd = await seedTransaction(giro.id, { amount: 60, counterparty: 'Erika Muster GmbH' });

    // Kein KI-Vorschlag für den eigenen Namen, nur für den fremden Empfänger
    const list = await refreshSuggestions();
    expect(list.items.map((s: any) => s.counterparty)).toEqual(['Erika Muster GmbH']);

    const candidates = (await api().get('/api/flows/candidates')).body.items;
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ key: `iban:${tagesgeld}`, iban: tagesgeld, count: 2, unmarked: 2, out: 2000 });
    // Bis zur Entscheidung zählen sie weiter als Ausgabe
    expect((await tx(a.id)).is_transfer).toBe(false);

    // Weder der eigene Name noch (später) die eigene IBAN taugen als Regel
    const byName = await api().post('/api/category-rules').send({ category: 'Versicherungen', pattern: 'Erika Muster', match_field: 'counterparty', match_type: 'exact' });
    expect(byName.status).toBe(400);
    expect((await api().post('/api/category-rules').send({ category: 'Versicherungen', pattern: 'Erika Muster GmbH', match_field: 'counterparty', match_type: 'exact' })).status).toBe(200);

    const created = await api().post('/api/accounts').send({ name: 'Tagesgeld', iban: tagesgeld });
    expect(created.body.linked).toBe(2);
    expect(await tx(b.id)).toMatchObject({ is_transfer: true, transfer_account_id: created.body.id });
    expect((await tx(fremd.id)).is_transfer).toBe(false);
    expect((await api().get('/api/flows/candidates')).body.items).toHaveLength(0);
    const byIban = await api().post('/api/category-rules').send({ category: 'Versicherungen', pattern: tagesgeld, match_field: 'counterparty_iban', match_type: 'keyword' });
    expect(byIban.status).toBe(400);
  });

  it('ordnet einen Vorschlag auf den eigenen Namen zu, ohne den Namen in die Erkennung zu schreiben', async () => {
    const giro = await seedAccount({ name: 'Giro', iban: GIRO });
    await prisma.bankAccount.update({ where: { id: giro.id }, data: { holder: 'Erika Muster' } });
    const miete = await seedAccount({ name: 'Mietkonto', iban: fakeIban(3), account_type: 'rental' });
    const ohneIban = await seedTransaction(giro.id, { amount: 150, counterparty: 'Erika Muster' });
    const bleibt = await seedTransaction(giro.id, { amount: 90, counterparty: 'Erika Muster', counterparty_iban: fakeIban(8) });

    const res = await api().post('/api/flows/candidates/assign').send({ key: 'name:erika muster', account_id: miete.id });
    expect(res.body.linked).toBe(1);
    expect(await tx(ohneIban.id)).toMatchObject({ is_transfer: true, transfer_account_id: miete.id, transfer_locked: true });
    expect((await prisma.bankAccount.findUniqueOrThrow({ where: { id: miete.id } })).match_rules).toBeNull();

    // „Keine Umbuchung“: bleibt eine normale Buchung und wird nicht mehr vorgeschlagen
    expect((await api().post('/api/flows/candidates/release').send({ key: `iban:${fakeIban(8)}` })).body.released).toBe(1);
    expect(await tx(bleibt.id)).toMatchObject({ is_transfer: false, transfer_locked: true });
    expect((await api().get('/api/flows/candidates')).body.items).toHaveLength(0);
  });

  it('schlägt nach „keine Umbuchung“ wieder eine Kategorie vor, aber keine Regel auf den eigenen Namen', async () => {
    await seedCategory('Versicherungen');
    const giro = await seedAccount({ name: 'Giro', iban: GIRO });
    await prisma.bankAccount.update({ where: { id: giro.id }, data: { holder: 'Erika Muster' } });
    const darlehen = fakeIban(8);
    await seedTransaction(giro.id, { bu_date: '2025-01-30', amount: 600, counterparty: 'Erika Muster', counterparty_iban: darlehen });
    await seedTransaction(giro.id, { bu_date: '2025-02-28', amount: 600, counterparty: 'Erika Muster', counterparty_iban: darlehen });
    await seedTransaction(giro.id, { bu_date: '2025-03-03', amount: 75, counterparty: 'Erika Muster' });
    expect((await refreshSuggestions()).items).toHaveLength(0);

    await api().post('/api/flows/candidates/release').send({ key: `iban:${darlehen}` });
    await api().post('/api/flows/candidates/release').send({ key: 'name:erika muster' });
    const list = await refreshSuggestions();
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ counterparty: 'Erika Muster', tx_count: 3 });
    // Mit und ohne IBAN gemischt: Es bliebe nur der Name, und der taugt nicht
    expect(list.items[0].rule.pattern).toBe('');
    const res = await api().post(`/api/suggestions/${list.items[0].id}/decide`).send({ action: 'accept', create_rule: true });
    expect(res.body).toMatchObject({ updated: 3, rule_created: false });
    expect(await prisma.categoryRule.count({ where: { userId: USER } })).toBe(0);
  });

  it('übernimmt beim Umstellen des Bestands nur IBANs, die sicher zu einem eigenen Konto gehören', async () => {
    const { migrateToIbanFirst } = await import('../cleanup.js');
    const giro = await seedAccount({ name: 'Giro', iban: GIRO });
    await prisma.bankAccount.update({ where: { id: giro.id }, data: { holder: 'Erika Muster' } });
    // Früher nur über den Namen erkannt, die IBAN stand nirgends
    const alt = await seedAccount({ name: 'Altes Giro', iban: fakeIban(2) });
    await prisma.bankAccount.update({ where: { id: alt.id }, data: { iban: null, match_rules: JSON.stringify({ ibans: [], names: ['Erika Muster'] }) } });
    const linked = async (overrides: Parameters<typeof seedTransaction>[1]) => {
      const t = await seedTransaction(giro.id, overrides);
      await prisma.transaction.update({ where: { id: t.id }, data: { is_transfer: true, transfer_account_id: alt.id } });
      return t.id;
    };
    const eigen = fakeIban(6);
    const a = await linked({ bu_date: '2025-01-10', amount: 400, counterparty: 'Erika Muster', counterparty_iban: eigen });
    const b = await linked({ bu_date: '2025-02-10', amount: 400, counterparty: 'MUSTER ERIKA', counterparty_iban: eigen });
    // Zufällig gleich hohe Zahlungen von jemand anderem, damals als Gegenbuchung verknüpft
    const einmal = await linked({ bu_date: '2025-03-01', amount: 250, direction: 'credit', counterparty: 'Max Fremd', counterparty_iban: fakeIban(7) });
    const zweimal = [
      await linked({ bu_date: '2025-03-05', amount: 80, counterparty: 'Lisa Fremd', counterparty_iban: FREMD }),
      await linked({ bu_date: '2025-04-05', amount: 80, counterparty: 'Lisa Fremd', counterparty_iban: FREMD }),
    ];
    // Nur einmal gesehen: reicht nicht, um eine IBAN zum eigenen Konto zu machen
    const selten = await linked({ bu_date: '2025-05-02', amount: 55, counterparty: 'Erika Muster', counterparty_iban: fakeIban(5) });
    const vonHand = await linked({ bu_date: '2025-06-01', amount: 30, counterparty: 'Max Fremd', counterparty_iban: fakeIban(7) });
    await prisma.transaction.update({ where: { id: vonHand }, data: { transfer_locked: true } });
    const aufNamen = await seedRule({ category: 'Versicherungen', pattern: 'erika  muster', match_field: 'counterparty', match_type: 'keyword' });
    const aufIban = await seedRule({ category: 'Versicherungen', pattern: GIRO, match_field: 'counterparty_iban', match_type: 'keyword' });
    const fremd = await seedRule({ category: 'Versicherungen', pattern: 'Lisa Fremd', match_field: 'counterparty', match_type: 'exact' });

    const result = await migrateToIbanFirst(USER);
    expect(result?.transfers).toEqual({ adopted: 1, released: 4, moved: 0, added: 0 });
    expect(JSON.parse((await prisma.bankAccount.findUniqueOrThrow({ where: { id: alt.id } })).match_rules!)).toEqual({ ibans: [eigen], names: ['Erika Muster'] });
    for (const id of [a, b]) expect(await tx(id)).toMatchObject({ is_transfer: true, transfer_account_id: alt.id });
    for (const id of [einmal, ...zweimal, selten]) expect(await tx(id)).toMatchObject({ is_transfer: false, transfer_account_id: null });
    // Was der Nutzer selbst festgelegt hat, bleibt
    expect(await tx(vonHand)).toMatchObject({ is_transfer: true, transfer_account_id: alt.id });

    expect(result?.ownRules).toBe(2);
    expect(await prisma.categoryRule.count({ where: { id: { in: [aufNamen.id, aufIban.id] } } })).toBe(0);
    expect(await prisma.categoryRule.count({ where: { id: fremd.id } })).toBe(1);
    // Die gelöste Buchung auf den eigenen Namen steht jetzt zur Entscheidung an
    const candidates = (await api().get('/api/flows/candidates')).body.items;
    expect(candidates.map((c: any) => c.key)).toEqual([`iban:${fakeIban(5)}`]);
  });
});

describe('KI-Vorschläge: Richtung und Kennung', () => {
  it('trennt Einnahmen und Ausgaben desselben Empfängers und legt die Regel mit Richtung an', async () => {
    await seedCategory('Versicherungen');
    await seedCategory('Nebeneinkünfte');
    const acc = await seedAccount();
    const iban = fakeIban(5);
    await seedTransaction(acc.id, { bu_date: '2025-01-05', amount: 40, counterparty: 'Erika Muster', counterparty_iban: iban });
    await seedTransaction(acc.id, { bu_date: '2025-02-05', amount: 40, counterparty: 'Erika Muster', counterparty_iban: iban });
    const einnahme = await seedTransaction(acc.id, { bu_date: '2025-02-10', amount: 900, direction: 'credit', counterparty: 'Erika Muster', counterparty_iban: iban });

    const list = await refreshSuggestions();
    expect(list.items).toHaveLength(2);
    const out = list.items.find((s: any) => s.direction === 'debit');
    const income = list.items.find((s: any) => s.direction === 'credit');
    expect(out).toMatchObject({ tx_count: 2, suggested_category: 'Versicherungen' });
    expect(out.rule).toMatchObject({ match_field: 'counterparty_iban', pattern: iban, direction: 'debit', recurring: true });
    expect(income).toMatchObject({ tx_count: 1, suggested_category: 'Nebeneinkünfte' });
    // Eine einzelne Zahlung: Regel möglich, aber nicht empfohlen
    expect(income.rule).toMatchObject({ direction: 'credit', recurring: false });

    const res = await api().post(`/api/suggestions/${out.id}/decide`).send({ action: 'accept', create_rule: true });
    expect(res.body).toMatchObject({ updated: 2, rule_created: true });
    expect(await prisma.categoryRule.findFirstOrThrow({ where: { userId: USER, pattern: iban } })).toMatchObject({ match_field: 'counterparty_iban', direction: 'debit', category: 'Versicherungen' });
    // Die Regel für Ausgaben fasst die Einnahme nicht an
    await api().post('/api/category-rules/apply').send({});
    expect((await tx(einnahme.id)).category).toBe('Sonstiges');
  });

  it('nimmt eine Kennung nur, wenn sie zu genau einem Empfänger gehört, sonst den genauen Namen', async () => {
    await seedCategory('Versicherungen');
    const acc = await seedAccount();
    // Zahlungsdienstleister: eine Gläubiger-ID, zwei Händler
    await seedTransaction(acc.id, { counterparty: 'Friseur Kamm', creditor_id: CREDITOR, type: 'Lastschrift' });
    await seedTransaction(acc.id, { counterparty: 'Blumen Rose', creditor_id: CREDITOR, type: 'Lastschrift' });
    await seedTransaction(acc.id, { counterparty: 'Muster Versicherung AG', creditor_id: CREDITOR_2, type: 'Lastschrift' });

    const list = await refreshSuggestions();
    const ruleOf = (name: string) => list.items.find((s: any) => s.counterparty === name).rule;
    expect(ruleOf('Friseur Kamm')).toMatchObject({ match_field: 'counterparty', match_type: 'exact', pattern: 'Friseur Kamm', direction: 'debit' });
    expect(ruleOf('Muster Versicherung AG')).toMatchObject({ match_field: 'creditor_id', pattern: CREDITOR_2, direction: 'debit', recurring: true });
  });

  it('gruppiert Kartenzahlungen über einen Abwickler nach dem Händler und bietet keine Regel auf den Abwickler an', async () => {
    await seedCategory('Versicherungen');
    const acc = await seedAccount();
    const card = (purpose: string, counterparty: string, extra: Parameters<typeof seedTransaction>[1] = {}) =>
      prisma.transaction.create({ data: {
        account_id: acc.id, bu_date: extra.bu_date ?? '2025-03-01', amount: 20, direction: 'debit', category: 'Sonstiges', type: 'Kartenzahlung',
        counterparty, purpose, description: `Kartenzahlung ${purpose}`, creditor_id: extra.creditor_id ?? null, counterparty_iban: extra.counterparty_iban ?? null,
        hash: `h-${Math.random()}`, dedup_key: `d-${Math.random()}`,
      } });
    // Bekannter Abwickler, seine Gläubiger-ID steht bei jedem Händler
    await card('Gasthof Linde/Musterstadt/DE/0', 'DZ BANK AG', { creditor_id: CREDITOR });
    await card('Gasthof Linde/Musterstadt/DE/0   02.04.2025 / 12:00', 'DZ BANK AG', { bu_date: '2025-04-02', creditor_id: CREDITOR });
    await card('Eiscafe Venezia 36 GIR 79500001/MUSTERSTADT/DE', 'Nexi Germany GmbH');
    await card('', 'Nexi Germany GmbH');
    // Unbekannter Abwickler: Der Zweck sieht nach Kartenzahlung aus und nennt jemand anderen
    await card('Buchladen Seite/Musterdorf/DE/0', 'Musterbank Kartenservice');
    // Der Händler selbst als Empfänger bleibt, wie er ist
    await card('Blumen Rose/Musterdorf/DE/0', 'Blumen Rose GmbH');
    await seedTransaction(acc.id, { counterparty: 'Übertrag', description: 'Übertrag auf Konto' });

    const list = await refreshSuggestions();
    const byName = new Map<string, any>(list.items.map((s: any) => [s.counterparty, s]));
    expect([...byName.keys()].sort()).toEqual(['Blumen Rose GmbH', 'Buchladen Seite', 'Eiscafe Venezia', 'Gasthof Linde', 'Nexi Germany GmbH', 'Übertrag']);
    expect(byName.get('Gasthof Linde')).toMatchObject({ tx_count: 2 });
    expect(byName.get('Gasthof Linde').rule).toMatchObject({ match_field: 'description', match_type: 'keyword', pattern: 'Gasthof Linde', direction: 'debit', recurring: true });
    expect(byName.get('Eiscafe Venezia').rule).toMatchObject({ match_field: 'description', pattern: 'Eiscafe Venezia', recurring: false });
    expect(byName.get('Buchladen Seite').rule.pattern).toBe('Buchladen Seite');
    expect(byName.get('Blumen Rose GmbH').rule).toMatchObject({ match_field: 'counterparty', match_type: 'exact', pattern: 'Blumen Rose GmbH' });
    // Abwickler ohne Händler im Text und eine Buchungsart als „Empfänger“: Vorschlag ja, Regel nein
    expect(byName.get('Nexi Germany GmbH').rule.pattern).toBe('');
    expect(byName.get('Übertrag').rule.pattern).toBe('');

    const res = await api().post(`/api/suggestions/${byName.get('Gasthof Linde').id}/decide`).send({ action: 'accept', create_rule: true });
    expect(res.body).toMatchObject({ updated: 2, rule_created: true });
    expect(await prisma.categoryRule.findFirstOrThrow({ where: { userId: USER } })).toMatchObject({ match_field: 'description', pattern: 'Gasthof Linde', direction: 'debit' });
    // Die anderen Zahlungen über denselben Abwickler bleiben offen
    expect(await prisma.transaction.count({ where: { category: 'Sonstiges' } })).toBe(5);
  });

  it('legt keine neue Kategorie fürs Sparen an', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, { counterparty: 'Depotbank', amount: 800 });
    const list = await refreshSuggestions();
    expect(list.items[0]).toMatchObject({ counterparty: 'Depotbank', suggested_category: 'Sonstiges', confidence: 'low', is_new_category: false });
  });
});

describe('Zuordnung neu aufbauen', () => {
  it('bewertet alles neu, was der Nutzer nicht selbst festgelegt hat', async () => {
    for (const name of ['Lebensmittel', 'Kleidung', 'Versicherungen', 'Geschenke']) await seedCategory(name);
    await seedRule({ category: 'Lebensmittel', pattern: 'REWE', match_field: 'counterparty', match_type: 'keyword' });
    const acc = await seedAccount();
    const set = async (counterparty: string, category: string, category_source: string) => {
      const t = await seedTransaction(acc.id, { counterparty, category });
      await prisma.transaction.update({ where: { id: t.id }, data: { category_source, category_locked: true } });
      return t.id;
    };
    const falsch = await set('REWE', 'Kleidung', 'ai');
    const ohneRegel = await set('Bäcker', 'Versicherungen', 'ai');
    const vomNutzer = await set('Bäcker', 'Geschenke', 'user');
    const passt = await set('REWE', 'Lebensmittel', 'ai');

    // Das übliche „Regeln anwenden“ lässt Festgeschriebenes in Ruhe
    expect((await api().post('/api/category-rules/apply').send({ dry_run: true })).body.changed).toBe(0);

    const dry = await api().post('/api/category-rules/apply').send({ dry_run: true, rebuild: true });
    expect(dry.body).toMatchObject({ changed: 2, reopened: 1, unlocked: 1, applied: false, rebuild: true });
    expect((await tx(falsch)).category).toBe('Kleidung');

    await prisma.categorySuggestion.create({ data: { userId: USER, group_key: 'cp:bäcker|out', counterparty: 'Bäcker', suggested_category: 'Versicherungen', status: 'accepted' } });
    await api().post('/api/category-rules/apply').send({ rebuild: true });
    expect(await tx(falsch)).toMatchObject({ category: 'Lebensmittel', category_source: 'rule', category_locked: false });
    expect(await tx(ohneRegel)).toMatchObject({ category: 'Sonstiges', category_source: null, category_locked: false });
    expect(await tx(vomNutzer)).toMatchObject({ category: 'Geschenke', category_source: 'user', category_locked: true });
    expect(await tx(passt)).toMatchObject({ category: 'Lebensmittel', category_source: 'rule', category_locked: false });
    expect(await prisma.categorySuggestion.count({ where: { userId: USER } })).toBe(0);
  });
});
