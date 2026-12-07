import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { createTestApp, api, cleanDatabase, seedAccount, seedTransaction, USER } from './helpers.js';
import { prisma } from '../prisma.js';
import { monthOverview } from '../insights.js';

const ai = vi.hoisted(() => ({ json: vi.fn() }));
vi.mock('../aiProvider.js', async (orig) => ({ ...(await orig() as any), aiJson: (_userId: string, prompt: string) => ai.json(prompt) }));

beforeAll(async () => {
  await createTestApp();
});
beforeEach(async () => {
  await cleanDatabase();
  ai.json.mockReset();
  ai.json.mockResolvedValue({ headline: 'H', summary: 'S', highlights: [], tips: [] });
});

const months = (n: number) => Array.from({ length: n }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}`);

describe('Wiederkehrende Zahlungen', () => {
  it('erkennt monatliche Abos und Preiserhöhungen', async () => {
    const acc = await seedAccount();
    for (const [i, m] of months(6).entries()) {
      await seedTransaction(acc.id, { counterparty: 'Fitnessclub', bu_date: `${m}-05`, amount: i < 4 ? 39.9 : 44.9 });
      await seedTransaction(acc.id, { counterparty: 'Netflix', bu_date: `${m}-03`, amount: 12.99 });
    }
    // Unregelmäßige Einkäufe sind kein Abo
    for (const d of ['2025-01-02', '2025-01-09', '2025-02-20', '2025-04-01', '2025-04-03', '2025-06-17']) {
      await seedTransaction(acc.id, { counterparty: 'Bäcker', bu_date: d, amount: 5 });
    }
    const res = await api().get('/api/insights/recurring');
    const names = res.body.items.map((r: any) => r.counterparty);
    expect(names).toContain('Netflix');
    expect(names).toContain('Fitnessclub');
    expect(names).not.toContain('Bäcker');

    const gym = res.body.items.find((r: any) => r.counterparty === 'Fitnessclub');
    expect(gym.rhythm).toBe('monatlich');
    expect(gym.price_change).toMatchObject({ from: 39.9, to: 44.9, since: '2025-05-05' });
    expect(gym.next_date).toBe('2025-07-05');
    expect(res.body.monthly_total).toBeGreaterThan(55);
  });
});

describe('Monatsübersicht und Budgets', () => {
  it('vergleicht mit dem Schnitt und zeigt Budgets mit Hochrechnung', async () => {
    const acc = await seedAccount();
    for (const m of months(5)) {
      await seedTransaction(acc.id, { category: 'Lebensmittel', counterparty: 'REWE', bu_date: `${m}-10`, amount: 140 });
      await seedTransaction(acc.id, { category: 'Lebensmittel', counterparty: 'REWE', bu_date: `${m}-11`, amount: 160 });
    }
    await seedTransaction(acc.id, { category: 'Lebensmittel', counterparty: 'Wochenmarkt', bu_date: '2025-06-01', amount: 100 });
    // Miete am 3. (wiederkehrend) wird nicht hochgerechnet
    for (const m of months(6)) await seedTransaction(acc.id, { category: 'Wohnen', counterparty: 'Vermieter', bu_date: `${m}-03`, amount: 950 });
    // Erstattung in einer Ausgabenkategorie ist keine Einnahme
    await seedTransaction(acc.id, { category: 'Lebensmittel', counterparty: 'REWE', bu_date: '2025-06-12', amount: 20, direction: 'credit' });
    await seedTransaction(acc.id, { category: 'Gehalt', bu_date: '2025-06-15', amount: 3000, direction: 'credit' });
    await api().put('/api/budgets').send({ category: 'Lebensmittel', amount: 250 });

    const res = await api().get('/api/insights/overview');
    expect(res.body.month).toBe('2025-06');
    expect(res.body.income).toBe(3000);
    const food = res.body.categories.find((c: any) => c.category === 'Lebensmittel');
    expect(food.spent).toBe(80);
    expect(food.avg).toBe(300);
    expect(food.budget).toBe(250);
    // Halber Monat vorbei (15. von 30 Tagen) → variable Ausgaben verdoppeln sich
    expect(food.projected).toBe(160);
    const rent = res.body.categories.find((c: any) => c.category === 'Wohnen');
    expect(rent.projected).toBe(950);

    // Verlauf: aufgelaufene Ausgaben bis zum letzten Buchungstag, die Erstattung am 12. zieht ab
    const pace = res.body.pace;
    expect(pace).toMatchObject({ days: 30, elapsed: 15, months: 5, projected: 1110 });
    expect(pace.current).toHaveLength(15);
    expect([pace.current[0], pace.current[1], pace.current[2], pace.current[11], pace.current[14]]).toEqual([100, 100, 1050, 1030, 1030]);
    // Üblich: Schnitt der fünf Vormonate (Miete am 3., Einkäufe am 10. und 11.)
    expect(pace.typical).toHaveLength(30);
    expect([pace.typical[1], pace.typical[2], pace.typical[9], pace.typical[10], pace.typical[29]]).toEqual([0, 950, 1090, 1250, 1250]);
  });

  it('zeigt abgeschlossene Monate ganz und ohne Hochrechnung, ohne Vormonate ohne Schnitt', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, { category: 'Lebensmittel', counterparty: 'REWE', bu_date: '2025-02-10', amount: 40 });
    await seedTransaction(acc.id, { category: 'Lebensmittel', counterparty: 'REWE', bu_date: '2025-03-05', amount: 60 });

    const feb = (await api().get('/api/insights/overview?month=2025-02')).body.pace;
    expect(feb).toMatchObject({ days: 28, elapsed: 28, typical: null, months: 0, projected: null });
    expect(feb.current).toHaveLength(28);
    expect([feb.current[8], feb.current[9], feb.current[27]]).toEqual([0, 40, 40]);

    // Der März ist der laufende Monat (neueste Buchung am 5.); der kürzere Februar bleibt ab dem 28. auf seinem Endstand
    const mar = (await api().get('/api/insights/overview')).body.pace;
    expect(mar).toMatchObject({ days: 31, elapsed: 5, months: 1 });
    expect(mar.current).toEqual([0, 0, 0, 0, 60]);
    expect([mar.typical[8], mar.typical[9], mar.typical[30]]).toEqual([0, 40, 40]);
  });

  it('rechnet im kürzeren Monat den Endstand der Vormonate ein', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, { category: 'Lebensmittel', counterparty: 'REWE', bu_date: '2025-01-10', amount: 40 });
    // Abbuchung am 31.: Der Februar hat diesen Tag nicht
    await seedTransaction(acc.id, { category: 'Reisen', counterparty: 'Kreditkarte', bu_date: '2025-01-31', amount: 500 });
    await seedTransaction(acc.id, { category: 'Lebensmittel', counterparty: 'REWE', bu_date: '2025-02-10', amount: 40 });

    const feb = (await api().get('/api/insights/overview')).body.pace;
    expect(feb).toMatchObject({ days: 28, elapsed: 10, months: 1 });
    expect([feb.typical[9], feb.typical[26], feb.typical[27]]).toEqual([40, 40, 540]);
  });

  it('löscht und benennt Budgets mit der Kategorie', async () => {
    const essen = (await api().post('/api/categories').send({ name: 'Essen' })).body;
    await api().put('/api/budgets').send({ category: 'Essen', amount: 100 });
    await api().patch(`/api/categories/${essen.id}`).send({ name: 'Restaurant' });
    expect((await prisma.budget.findMany({ where: { userId: USER } })).map(b => b.category)).toEqual(['Restaurant']);
    await api().delete('/api/budgets/Restaurant');
    expect(await prisma.budget.count({ where: { userId: USER } })).toBe(0);
  });
});

describe('Auffälligkeiten', () => {
  it('meldet ungewöhnlich hohe Beträge bei bekannten Empfängern', async () => {
    const acc = await seedAccount();
    for (const m of months(5)) await seedTransaction(acc.id, { counterparty: 'Stadtwerke', bu_date: `${m}-15`, amount: 80 });
    await seedTransaction(acc.id, { counterparty: 'Stadtwerke', bu_date: '2025-06-15', amount: 240 });
    const res = await api().get('/api/insights/anomalies');
    const hit = res.body.items.find((a: any) => a.kind === 'unusual_amount');
    expect(hit.link.counterparty).toBe('Stadtwerke');
    expect(hit.amount).toBe(160);
  });
});

describe('Saldoverlauf', () => {
  it('nimmt je Monat den letzten Saldo und füllt Lücken auf', async () => {
    const { prisma } = await import('../prisma.js');
    const a = await seedAccount({ name: 'Giro' });
    const b = await seedAccount({ name: 'Tagesgeld', iban: 'DE00999', account_type: 'checking' });
    const t1 = await seedTransaction(a.id, { bu_date: '2025-01-10' });
    const t2 = await seedTransaction(b.id, { bu_date: '2025-01-20' });
    const t3 = await seedTransaction(a.id, { bu_date: '2025-02-10' });
    await prisma.transaction.update({ where: { id: t1.id }, data: { balance_after: 1000 } });
    await prisma.transaction.update({ where: { id: t2.id }, data: { balance_after: 500 } });
    await prisma.transaction.update({ where: { id: t3.id }, data: { balance_after: 1200 } });
    const res = await api().get('/api/insights/balance');
    expect(res.body.series).toEqual([
      { month: '2025-01', total: 1500, accounts: { Giro: 1000, Tagesgeld: 500 } },
      { month: '2025-02', total: 1700, accounts: { Giro: 1200, Tagesgeld: 500 } },
    ]);
  });
});

describe('Chat-Verlauf', () => {
  it('speichert, listet, benennt und löscht Unterhaltungen', async () => {
    const messages = [
      { id: 'm1', role: 'user', parts: [{ type: 'text', content: 'Wie viel habe ich im Mai für Lebensmittel ausgegeben?' }] },
      { id: 'm2', role: 'assistant', parts: [{ type: 'text', content: '312 €' }] },
    ];
    const put = await api().put('/api/chat/threads/t-1').send({ messages });
    expect(put.body.title).toBe('Wie viel habe ich im Mai für Lebensmittel ausgegeben?');

    const got = await api().get('/api/chat/threads/t-1');
    expect(got.body.messages).toEqual(messages);

    await api().put('/api/chat/threads/t-1').send({ messages: [...messages, { id: 'm3', role: 'user', parts: [] }] });
    expect((await api().get('/api/chat/threads')).body[0].message_count).toBe(3);

    await api().patch('/api/chat/threads/t-1').send({ title: 'Lebensmittel Mai' });
    expect((await api().get('/api/chat/threads')).body[0].title).toBe('Lebensmittel Mai');

    await api().delete('/api/chat/threads/t-1');
    expect((await api().get('/api/chat/threads')).body).toHaveLength(0);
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

// ── KI-Monatsrückblick ──────────────────────────────────────────────

/** Fakten, die das Modell bekommen hat (JSON-Block im Prompt) */
function factsOfLastCall() {
  const prompt = String(ai.json.mock.calls.at(-1)![0]);
  return JSON.parse(prompt.slice(prompt.indexOf('{'), prompt.indexOf('\n}\n') + 2));
}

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
