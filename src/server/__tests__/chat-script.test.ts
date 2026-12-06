import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { runAnalysisScript, stripAsync } from '../chatScript.js';
import { createTestApp, cleanDatabase, seedAccount, seedTransaction, USER } from './helpers.js';
import { buildTools } from '../chat.js';


const fns = {
  numbers: async (args: any) => ({ rows: [1, 2, 3].map(n => n * (args.factor ?? 1)) }),
  broken: async () => ({ error: 'Kaputt' }),
};

describe('runAnalysisScript', () => {
  it('ruft Funktionen auf und gibt das berechnete Ergebnis zurück', async () => {
    const r = await runAnalysisScript(
      `const a = numbers({ factor: 2 }); console.log('n', a.rows.length); return { total: sum(a.rows), avg: avg(a.rows) };`,
      fns,
    );
    expect(r.error).toBeUndefined();
    expect(r.result).toEqual({ total: 12, avg: 4 });
    expect(r.logs).toEqual(['n 3']);
    expect(r.calls).toBe(1);
  });

  it('entfernt await/async statt zu scheitern', async () => {
    const r = await runAnalysisScript(`const a = await numbers(); const f = async (x) => x * 10; return f(a.rows[0]);`, fns);
    expect(r.result).toBe(10);
  });

  it('meldet Fehler aus Skript und Funktionen', async () => {
    expect((await runAnalysisScript(`return broken();`, fns)).error).toContain('Kaputt');
    expect((await runAnalysisScript(`return nichtDa();`, fns)).error).toMatch(/nichtDa/);
  });

  it('bricht Endlosschleifen nach dem Zeitlimit ab', async () => {
    const r = await runAnalysisScript(`while (true) {}`, fns, { timeMs: 200 });
    expect(r.error).toMatch(/Zeitlimit/);
  });

  it('begrenzt Funktionsaufrufe und Ergebnisgröße', async () => {
    const calls = await runAnalysisScript(`for (let i = 0; i < 5; i++) numbers(); return 1;`, fns, { maxCalls: 3 });
    expect(calls.error).toMatch(/Zu viele Funktionsaufrufe/);
    const big = await runAnalysisScript(`return 'x'.repeat(100);`, fns, { maxResultChars: 50 });
    expect(big.error).toMatch(/zu groß/);
  });

  it('hat keinen Zugriff auf Node', async () => {
    const r = await runAnalysisScript(`return typeof process + ',' + typeof require + ',' + typeof fetch;`, fns);
    expect(r.result).toBe('undefined,undefined,undefined');
  });
});

describe('Chat-Tool runAnalysis', () => {
  beforeAll(async () => { await createTestApp(); });
  beforeEach(async () => { await cleanDatabase(); });

  const run = (script: string) => {
    const t = (buildTools(USER) as any[]).find(x => x.name === 'runAnalysis');
    return t.execute({ script });
  };

  it('rechnet mit Buchungen und Summen des Nutzers', async () => {
    const acc = await seedAccount();
    await seedTransaction(acc.id, { counterparty: 'Hausverwaltung', category: 'Wohnen', amount: 800, bu_date: '2025-03-01' });
    await seedTransaction(acc.id, { counterparty: 'REWE', category: 'Lebensmittel', amount: 40, bu_date: '2025-03-10' });
    await seedTransaction(acc.id, { counterparty: 'REWE', category: 'Lebensmittel', amount: 60, bu_date: '2025-03-12' });
    const res = await run(`
      const txs = transactions({ dateFrom: '2025-03-01', dateTo: '2025-03-31', direction: 'debit' });
      const ohneMiete = txs.filter(t => t.category !== 'Wohnen');
      const agg = aggregate({ groupBy: 'category', dateFrom: '2025-03-01', dateTo: '2025-03-31' });
      return { ohneMiete: sum(ohneMiete, t => t.amount), anzahl: ohneMiete.length, gruppen: agg.rows.length };
    `);
    expect(res.result).toEqual({ ohneMiete: 100, anzahl: 2, gruppen: 2 });
  });

  it('gibt bei gleichnamiger Variable einen Hinweis', async () => {
    const res = await run(`const transactions = transactions({}); return transactions.length;`);
    expect(res.error).toBeTruthy();
    expect(res.hint).toMatch(/Variable umbenennen/);
  });
});

describe('Skript vorbereiten', () => {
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
