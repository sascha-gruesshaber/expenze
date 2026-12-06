import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { createTestApp, api, cleanDatabase, seedAccount, seedTransaction, seedImportLog } from './helpers.js';
import { ensureBuiltinTemplates, invalidateTemplateCache } from '../parsers/registry.js';

const TEST_CSV_HEADER = 'Bezeichnung Auftragskonto;IBAN Auftragskonto;BIC Auftragskonto;Bankname Auftragskonto;Buchungstag;Valutadatum;Name Zahlungsbeteiligter;IBAN Zahlungsbeteiligter;BIC (SWIFT-Code) Zahlungsbeteiligter;Buchungstext;Verwendungszweck;Betrag;Waehrung;Saldo nach Buchung;Bemerkung;Kategorie;Steuerrelevant;Glaeubiger ID;Mandatsreferenz';
const TEST_CSV = [
  TEST_CSV_HEADER,
  'Max Mustermann;DE89370400440532013000;COBADEFFXXX;Testbank;15.01.2025;15.01.2025;REWE MARKT;DE11111111111111111111;COBADEFFXXX;Lastschrift;Einkauf REWE;-42,50;EUR;1000,00;;;;DE123;REF001',
].join('\n');

beforeAll(async () => {
  await createTestApp();
  await ensureBuiltinTemplates();
});
beforeEach(async () => {
  await cleanDatabase();
  // Create a test template that matches the CSV header (Volksbank built-in was removed)
  const { prisma } = await import('../prisma.js');
  await prisma.bankTemplate.upsert({
    where: { id: 'test-volksbank' },
    update: {},
    create: {
      id: 'test-volksbank',
      name: 'Test Volksbank',
      config: JSON.stringify({
        detection: { headerStartsWith: TEST_CSV_HEADER },
        csv: { delimiter: ';', minColumnsPerRow: 5 },
        columns: {
          iban: { column: 'IBAN Auftragskonto' },
          bank_name: { column: 'Bankname Auftragskonto' },
          bu_date: { column: 'Buchungstag' },
          value_date: { column: 'Valutadatum' },
          type: { column: 'Buchungstext' },
          counterparty: { column: 'Name Zahlungsbeteiligter' },
          counterparty_iban: { column: 'IBAN Zahlungsbeteiligter' },
          counterparty_bic: { column: 'BIC (SWIFT-Code) Zahlungsbeteiligter' },
          purpose: { column: 'Verwendungszweck' },
          amount: { column: 'Betrag' },
          currency: { column: 'Waehrung' },
          balance_after: { column: 'Saldo nach Buchung' },
          creditor_id: { column: 'Glaeubiger ID' },
          mandate_reference: { column: 'Mandatsreferenz' },
        },
        descriptionTemplate: '{type} {purpose}',
        hashFields: ['iban', 'bu_date', 'value_date', 'amount', 'direction', 'counterparty'],
      }),
      is_builtin: false,
      enabled: true,
      userId: 'test-user-id',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
  });
  invalidateTemplateCache();
});

async function waitFor(id: number, statuses: string[]) {
  const { drainWorker } = await import('../importManager.js');
  await drainWorker();
  for (let i = 0; i < 50; i++) {
    const res = await api().get(`/api/imports/${id}`);
    if (statuses.includes(res.body.status)) return res.body;
    await new Promise(r => setTimeout(r, 50));
  }
  throw new Error('Import-Status nicht erreicht');
}

async function upload(csv: string, name = 'umsaetze.csv') {
  const res = await api().post('/api/imports').attach('files', Buffer.from(csv), name);
  expect(res.status).toBe(200);
  return res.body.jobs[0].id as number;
}

async function importAndConfirm(csv: string, name = 'umsaetze.csv') {
  const id = await upload(csv, name);
  const review = await waitFor(id, ['needs_review', 'error']);
  expect(review.status).toBe('needs_review');
  await api().post(`/api/imports/${id}/confirm`).send({});
  return waitFor(id, ['done', 'error']);
}

describe('Import-Jobs', () => {
  it('legt einen Job an und liefert eine Vorschau', async () => {
    const id = await upload(TEST_CSV);
    const job = await waitFor(id, ['needs_review']);
    expect(job.total).toBe(1);
    expect(job.preview.transactions).toHaveLength(1);
    expect(job.preview.transactions[0].isDuplicate).toBe(false);

    const list = await api().get('/api/imports');
    expect(list.body.attention).toBe(1);
  });

  it('importiert nach Bestätigung und verknüpft die Buchungen mit dem Import', async () => {
    const job = await importAndConfirm(TEST_CSV);
    expect(job.status).toBe('done');
    expect(job.records_imported).toBe(1);

    const txRes = await api().get(`/api/imports/${job.id}/transactions`);
    expect(txRes.body.transactions).toHaveLength(1);
    expect(txRes.body.transactions[0].import_id).toBe(job.id);
  });

  it('übernimmt automatisch, wenn Auto-Import aktiv ist', async () => {
    await api().put('/api/settings/import-auto-approve').send({ enabled: true });
    const id = await upload(TEST_CSV);
    const job = await waitFor(id, ['done', 'error']);
    expect(job.status).toBe('done');
  });

  it('schließt einen erneuten Import derselben Datei (nur Duplikate) ohne Prüfung ab', async () => {
    await importAndConfirm(TEST_CSV);
    const id = await upload(TEST_CSV, 'nochmal.csv');
    const job = await waitFor(id, ['done', 'error', 'needs_review']);
    expect(job.status).toBe('done');
    expect(job.duplicates).toBe(1);
    expect(job.records_imported).toBe(0);
  });

  it('zeigt Duplikate in der Vorschau, wenn auch neue Buchungen dabei sind', async () => {
    await importAndConfirm(TEST_CSV);
    const extra = TEST_CSV.split('\n')[1].replace(/\d+,\d{2}/, '99,99');
    const id = await upload([TEST_CSV.trimEnd(), extra].join('\n'), 'mehr.csv');
    const job = await waitFor(id, ['needs_review']);
    expect(job.duplicates).toBe(1);
    expect(job.preview.transactions.filter((t: any) => t.isDuplicate)).toHaveLength(1);
  });

  it('behält gleiche Buchungen (gleicher Tag, gleicher Betrag) in einer Datei', async () => {
    const row = TEST_CSV.split('\n')[1];
    const csv = [TEST_CSV_HEADER, row, row].join('\n');
    const job = await importAndConfirm(csv);
    expect(job.records_imported).toBe(2);
  });

  it('verwirft bei Überschneidung nur so viele Zeilen, wie schon vorhanden sind', async () => {
    const row = TEST_CSV.split('\n')[1];
    await importAndConfirm([TEST_CSV_HEADER, row].join('\n'), 'teil1.csv');
    // Zweite Datei enthält dieselbe Buchung zweimal: eine ist neu
    const job = await importAndConfirm([TEST_CSV_HEADER, row, row].join('\n'), 'teil2.csv');
    expect(job.records_imported).toBe(1);
  });

  it('kann einen Import verwerfen, solange er nicht importiert ist', async () => {
    const id = await upload(TEST_CSV);
    await waitFor(id, ['needs_review']);
    const res = await api().delete(`/api/imports/${id}`);
    expect(res.status).toBe(200);
    const list = await api().get('/api/imports');
    expect(list.body.jobs.find((j: any) => j.id === id)).toBeUndefined();
  });
});

describe('Import: Konto, Abbruch, Sackgassen', () => {
  const NO_ACCOUNT_HEADER = 'Datum;Empfaenger;Zweck;Betrag';
  const noAccountCsv = (amount: string) => [NO_ACCOUNT_HEADER, `15.01.2025;REWE;Einkauf;${amount}`].join('\n');
  async function noAccountTemplate() {
    const { prisma } = await import('../prisma.js');
    await prisma.bankTemplate.create({
      data: {
        id: 'test-ohne-konto', name: 'Ohne Konto', is_builtin: false, enabled: true, userId: 'test-user-id',
        created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        config: JSON.stringify({
          detection: { headerStartsWith: NO_ACCOUNT_HEADER }, csv: { delimiter: ';', minColumnsPerRow: 4 },
          columns: { bu_date: { column: 'Datum' }, counterparty: { column: 'Empfaenger' }, purpose: { column: 'Zweck' }, amount: { column: 'Betrag' } },
          descriptionTemplate: '{purpose}', hashFields: ['bu_date', 'amount', 'direction', 'counterparty'],
        }),
      },
    });
    invalidateTemplateCache();
    return prisma;
  }

  it('gibt Buchungen aus einer Datei ohne Kontospalte ein Konto und erkennt sie beim nächsten Mal als Dublette', async () => {
    const prisma = await noAccountTemplate();
    const first = await importAndConfirm(noAccountCsv('-12,50'), 'a.csv');
    expect(first.records_imported).toBe(1);
    expect(await prisma.transaction.count({ where: { account_id: null } })).toBe(0);
    expect((await api().get('/api/transactions/page')).body.total).toBe(1);

    // Zweite Datei: dieselbe Buchung plus eine neue, kein zweites Konto
    const second = await importAndConfirm([noAccountCsv('-12,50'), '16.01.2025;ALDI;Einkauf;-8.40'].join('\n'), 'b.csv');
    expect(second.records_imported).toBe(1);
    expect(await prisma.bankAccount.count()).toBe(1);
    expect((await prisma.transaction.findFirstOrThrow({ where: { counterparty: 'ALDI' } })).amount).toBe(8.4);
  });

  it('hält eine gleiche Buchung bei einer anderen Bank nicht für eine Dublette, wenn die Datei kein Konto nennt', async () => {
    const { planDuplicates } = await import('../importManager.js');
    const { prisma } = await import('../prisma.js');
    const tx = (bank: string) => ({ account_number: 'unknown', iban: null, bank_name: bank, bu_date: '2025-01-15', amount: 12.5, direction: 'debit', hash: `h-${bank}` }) as any;
    const a = await seedAccount({ name: 'A', bank: 'Bank A', iban: '' });
    const first = await planDuplicates([tx('Bank A')], 'test-user-id');
    await seedTransaction(a.id, { bu_date: '2025-01-15', amount: 12.5, dedup_key: first.dedupKeys[0] });
    expect(await prisma.transaction.count()).toBe(1);

    expect((await planDuplicates([tx('Bank A')], 'test-user-id')).isDuplicate).toEqual([true]);
    expect((await planDuplicates([tx('Bank B')], 'test-user-id')).isDuplicate).toEqual([false]);
  });

  it('überspringt Zeilen ohne lesbaren Betrag', async () => {
    await noAccountTemplate();
    const id = await upload([noAccountCsv('-12,50'), '16.01.2025;ALDI;Einkauf;'].join('\n'));
    const job = await waitFor(id, ['needs_review', 'error']);
    expect(job.total).toBe(1);
  });

  it('verwirft mit einem abgebrochenen Import auch dessen schon geschriebene Buchungen', async () => {
    const { prisma } = await import('../prisma.js');
    const job = await importAndConfirm(TEST_CSV);
    await prisma.importLog.update({ where: { id: job.id }, data: { status: 'error' } });
    const res = await api().delete(`/api/imports/${job.id}`);
    expect(res.body.deleted_transactions).toBe(1);
    expect(await prisma.transaction.count()).toBe(0);
  });

  it('reiht einen erledigten Import nicht über die Vorlagen-Auswahl wieder ein und hängt den Worker nicht auf', async () => {
    const { prisma } = await import('../prisma.js');
    const job = await importAndConfirm(TEST_CSV);
    expect((await api().post(`/api/imports/${job.id}/template`).send({ templateId: 'test-volksbank' })).status).toBe(409);
    // Ein eingereihter Job ohne Datei endet als Fehler statt den Worker endlos zu beschäftigen
    await prisma.importLog.update({ where: { id: job.id }, data: { status: 'queued' } });
    const { kickWorker } = await import('../importManager.js');
    await kickWorker();
    expect((await waitFor(job.id, ['error'])).status).toBe('error');
  });

  it('hält gleiche Buchungen auf zwei Konten nicht für Dubletten', async () => {
    const { planDuplicates } = await import('../importManager.js');
    const a = await seedAccount({ name: 'A', iban: 'DE11111111111111111111' });
    const { prisma } = await import('../prisma.js');
    const base = { account_number: '', bu_date: '2025-01-31', amount: 4.9, direction: 'debit', hash: 'gleich' };
    const { computeDedupKey } = await import('../importManager.js');
    await prisma.transaction.create({ data: { account_id: a.id, account_number: '', bu_date: base.bu_date, amount: 4.9, direction: 'debit', hash: 'gleich', dedup_key: computeDedupKey({ ...base, iban: 'DE11111111111111111111' }) } });
    const plan = await planDuplicates([
      { ...base, iban: 'DE22222222222222222222' } as any,
      { ...base, iban: 'DE11111111111111111111' } as any,
    ], 'test-user-id');
    expect(plan.isDuplicate).toEqual([false, true]);
  });
});

describe('DELETE /api/imports/:id', () => {
  it('löscht nur die Buchungen dieses Imports, auch bei gleichem Dateinamen', async () => {
    const first = await importAndConfirm(TEST_CSV, 'Umsaetze.csv');
    const other = TEST_CSV.replace('15.01.2025;15.01.2025', '15.02.2025;15.02.2025');
    const second = await importAndConfirm(other, 'Umsaetze.csv');
    expect(second.records_imported).toBe(1);

    const res = await api().delete(`/api/imports/${first.id}`);
    expect(res.body.deleted_transactions).toBe(1);
    const txRes = await api().get('/api/transactions');
    expect(txRes.body.length).toBe(1);
  });

  it('löscht Altbestand ohne import_id über den Dateinamen', async () => {
    const account = await seedAccount();
    const importLog = await seedImportLog({ filename: 'delete-test.csv', records_imported: 2 });

    await seedTransaction(account.id, { description: 'TX1', hash: 'h1', dedup_key: 'd1' });
    await seedTransaction(account.id, { description: 'TX2', hash: 'h2', dedup_key: 'd2' });

    const { prisma } = await import('../prisma.js');
    await prisma.transaction.updateMany({
      where: { account_id: account.id },
      data: { source_file: 'delete-test.csv' },
    });

    const res = await api().delete(`/api/imports/${importLog.id}`);
    expect(res.status).toBe(200);
    expect(res.body.deleted_transactions).toBe(2);

    const txRes = await api().get('/api/transactions');
    expect(txRes.body.length).toBe(0);
  });

  it('returns 404 for non-existent import', async () => {
    const res = await api().delete('/api/imports/99999');
    expect(res.status).toBe(404);
  });
});
