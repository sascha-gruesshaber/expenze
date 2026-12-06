import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { createTestApp, cleanDatabase } from './helpers.js';
import { prisma } from '../prisma.js';
import { findHeaderLineIndex, guessHeaderLineIndex, sliceFromLine } from '../parsers/csvUtils.js';
import { parseWithTemplate } from '../parsers/templateParser.js';
import { detectParser, detectAllParsers, ensureBuiltinTemplates, invalidateTemplateCache } from '../parsers/registry.js';
import type { BankTemplateConfig } from '../parsers/types.js';

// KI-Aufrufe abfangen: wir prüfen nur, welche Probe die KI bekäme
const aiMock = vi.hoisted(() => ({ lastSample: '' }));
vi.mock('../aiProvider.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../aiProvider.js')>()),
  hasAiForUser: vi.fn(async () => true),
}));
vi.mock('../templateAi.js', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../templateAi.js')>();
  return {
    ...orig,
    generateTemplateConfig: vi.fn(async (sample: string) => {
      aiMock.lastSample = sample;
      return {
        detection: { headerStartsWith: sample.split('\n', 1)[0] },
        csv: { delimiter: 'auto', minColumnsPerRow: 3 },
        columns: {
          bu_date: { column: 'Buchungsdatum' },
          counterparty: { column: 'Zahlungsempfänger' },
          amount: { column: 'Betrag (€)' },
          purpose: { column: 'Verwendungszweck' },
        },
        descriptionTemplate: '{purpose}',
        hashFields: ['bu_date', 'amount', 'counterparty'],
      } satisfies BankTemplateConfig;
    }),
  };
});

const USER = 'test-user-id';

// Alle Werte erfunden: Null-IBAN, Testnamen, runde Testbeträge
const GIRO_HEADER = '"Buchungsdatum";"Wertstellung";"Zahlungsempfänger";"Verwendungszweck";"IBAN";"Betrag (€)"';
const GIRO_ROWS = [
  '"02.01.2025";"02.01.2025";"Testladen A";"Einkauf Test 1";"DE00000000000000000000";"-10,00"',
  '"03.01.2025";"03.01.2025";"Testfirma B";"Gutschrift Test 2";"DE00000000000000000000";"100,00"',
];
const GIRO_WITH_PREAMBLE = [
  '"Konto";"DE00 0000 0000 0000 0000 00"',
  '""',
  '"Zeitraum:";"01.01.2025 - 31.01.2025"',
  '"Kontostand vom 31.01.2025:";"1.000,00 €"',
  '',
  GIRO_HEADER,
  ...GIRO_ROWS,
].join('\n');
const GIRO_PLAIN = [GIRO_HEADER, ...GIRO_ROWS].join('\n');

const CARD_WITH_PREAMBLE = [
  'Umsätze Testkarte;',
  'Karte;Visa Test **** 0000;',
  'Zeitraum;01.01.2025 - 31.01.2025;',
  '',
  'Belegdatum;Buchungsdatum;Beschreibung;Betrag;Währung',
  '05.01.2025;06.01.2025;Testshop Online;-20,00;EUR',
  '07.01.2025;08.01.2025;Testhotel;-30,00;EUR',
].join('\r\n');

const giroConfig = (detector: string): BankTemplateConfig => ({
  detection: { headerStartsWith: detector },
  csv: { delimiter: 'auto', minColumnsPerRow: 3 },
  columns: {
    bu_date: { column: 'Buchungsdatum' },
    counterparty: { column: 'Zahlungsempfänger' },
    amount: { column: 'Betrag (€)' },
    purpose: { column: 'Verwendungszweck' },
  },
  descriptionTemplate: '{purpose}',
  hashFields: ['bu_date', 'amount', 'counterparty'],
});

const cardConfig: BankTemplateConfig = {
  detection: { headerStartsWith: 'Belegdatum;Buchungsdatum;Beschreibung;Betrag;Währung' },
  csv: { delimiter: 'auto', minColumnsPerRow: 4 },
  columns: {
    bu_date: { column: 'Buchungsdatum' },
    counterparty: { column: 'Beschreibung' },
    amount: { column: 'Betrag' },
    currency: { column: 'Währung' },
  },
  descriptionTemplate: '{counterparty}',
  hashFields: ['bu_date', 'amount', 'counterparty'],
};

describe('Kopfzeile finden (csvUtils)', () => {
  it('findet das Erkennungsmerkmal hinter einem Vorspann', () => {
    expect(findHeaderLineIndex(GIRO_WITH_PREAMBLE, GIRO_HEADER, 'exact')).toBe(5);
    expect(findHeaderLineIndex(GIRO_WITH_PREAMBLE, '"Buchungsdatum"', 'prefix')).toBe(5);
    expect(findHeaderLineIndex(GIRO_PLAIN, GIRO_HEADER, 'exact')).toBe(0);
    expect(findHeaderLineIndex(GIRO_PLAIN, '', 'prefix')).toBe(-1);
    expect(findHeaderLineIndex('﻿' + GIRO_PLAIN, GIRO_HEADER, 'exact')).toBe(0);
  });

  it('schätzt die Kopfzeile ohne Vorlage', () => {
    expect(guessHeaderLineIndex(GIRO_PLAIN)).toBe(0);
    expect(guessHeaderLineIndex(GIRO_WITH_PREAMBLE)).toBe(5);
    expect(guessHeaderLineIndex(CARD_WITH_PREAMBLE)).toBe(4);
    expect(guessHeaderLineIndex('a;b;c')).toBe(0);
    expect(guessHeaderLineIndex('')).toBe(0);
  });

  it('schneidet den Text ab einer Zeile', () => {
    expect(sliceFromLine('a\r\nb\r\nc', 1)).toBe('b\r\nc');
    expect(sliceFromLine('a\nb', 0)).toBe('a\nb');
    expect(sliceFromLine('a\nb', 5)).toBe('');
  });
});

describe('parseWithTemplate mit Vorspann', () => {
  it('liest Buchungen hinter dem Vorspann (Kopfzeile über Erkennungsmerkmal)', () => {
    const txs = parseWithTemplate(giroConfig(GIRO_HEADER), 'Test', GIRO_WITH_PREAMBLE, 'test.csv');
    expect(txs).toHaveLength(2);
    expect(txs[0]).toMatchObject({ bu_date: '2025-01-02', counterparty: 'Testladen A', amount: 10, direction: 'debit' });
    expect(txs[1]).toMatchObject({ bu_date: '2025-01-03', amount: 100, direction: 'credit' });
  });

  it('findet die Kopfzeile über die Spaltennamen, wenn das Merkmal nicht passt', () => {
    const txs = parseWithTemplate(giroConfig('Passt nirgends'), 'Test', GIRO_WITH_PREAMBLE, 'test.csv');
    expect(txs).toHaveLength(2);
  });

  it('bestimmt das Trennzeichen aus der Kopfzeile, nicht aus dem Vorspann', () => {
    const text = ['Export, Testbank, Januar, 2025', '', ...CARD_WITH_PREAMBLE.split('\r\n').slice(4)].join('\n');
    const txs = parseWithTemplate(cardConfig, 'Test', text, 'test.csv');
    expect(txs).toHaveLength(2);
    expect(txs[0]).toMatchObject({ bu_date: '2025-01-06', counterparty: 'Testshop Online', amount: 20, currency: 'EUR' });
  });

  it('liest Kreditkarten-Export mit CRLF und Vorspann', () => {
    expect(parseWithTemplate(cardConfig, 'Test', CARD_WITH_PREAMBLE, 'test.csv')).toHaveLength(2);
  });

  it('Datei ohne Vorspann liest wie bisher', () => {
    expect(parseWithTemplate(giroConfig(GIRO_HEADER), 'Test', GIRO_PLAIN, 'test.csv')).toHaveLength(2);
    expect(parseWithTemplate(giroConfig('"Buchungsdatum"'), 'Test', GIRO_PLAIN, 'test.csv')).toHaveLength(2);
  });
});

describe('Vorlagen-Erkennung mit Vorspann (registry)', () => {
  beforeAll(async () => {
    await createTestApp();
    await ensureBuiltinTemplates();
  });
  beforeEach(async () => {
    await cleanDatabase();
    invalidateTemplateCache();
  });

  async function addTemplate(id: string, config: BankTemplateConfig) {
    const now = new Date().toISOString();
    await prisma.bankTemplate.create({
      data: { id, name: id, config: JSON.stringify(config), is_builtin: false, enabled: true, userId: USER, created_at: now, updated_at: now },
    });
    invalidateTemplateCache();
  }

  it('erkennt eine Vorlage, deren Kopfzeile hinter dem Vorspann steht', async () => {
    await addTemplate('tpl-giro', giroConfig(GIRO_HEADER));
    await addTemplate('tpl-card', cardConfig);
    expect((await detectParser(GIRO_WITH_PREAMBLE, USER))?.bankId).toBe('tpl-giro');
    expect((await detectParser(CARD_WITH_PREAMBLE, USER))?.bankId).toBe('tpl-card');
    expect((await detectAllParsers(CARD_WITH_PREAMBLE, USER)).map(m => m.id)).toEqual(['tpl-card']);
  });

  it('eine Vorlage für die erste Zeile wird nicht von einem späteren Treffer verdrängt', async () => {
    // tpl-late passt (per Präfix) erst auf eine Datenzeile, tpl-first auf die Kopfzeile in Zeile 0
    await addTemplate('tpl-late', giroConfig('"02.01.2025"'));
    await addTemplate('tpl-first', giroConfig('"Buchungsdatum"'));
    expect((await detectParser(GIRO_PLAIN, USER))?.bankId).toBe('tpl-first');
    expect((await detectAllParsers(GIRO_PLAIN, USER)).map(m => m.id)).toEqual(['tpl-first']);
  });

  it('fremde Vorlagen bleiben außen vor', async () => {
    const now = new Date().toISOString();
    await prisma.user.upsert({
      where: { id: 'other-user' },
      update: {},
      create: { id: 'other-user', name: 'Andere', email: 'other@example.com', emailVerified: false, createdAt: new Date(), updatedAt: new Date() },
    });
    await prisma.bankTemplate.create({
      data: { id: 'tpl-other', name: 'x', config: JSON.stringify(giroConfig(GIRO_HEADER)), is_builtin: false, enabled: true, userId: 'other-user', created_at: now, updated_at: now },
    });
    invalidateTemplateCache();
    expect(await detectParser(GIRO_WITH_PREAMBLE, USER)).toBeNull();
  });
});

describe('KI-Vorlage aus CSV mit Vorspann (parser.ts)', () => {
  beforeAll(async () => {
    await createTestApp();
    await ensureBuiltinTemplates();
  });
  beforeEach(async () => {
    await cleanDatabase();
    invalidateTemplateCache();
  });

  it('gibt der KI die Probe ab der Kopfzeile und erkennt über die ganze Kopfzeile', async () => {
    const { parseFile } = await import('../parsers/parseFile.js');
    const result = await parseFile(Buffer.from(GIRO_WITH_PREAMBLE, 'utf-8'), 'export.csv', undefined, USER);
    expect(aiMock.lastSample.split('\n')[0]).toBe(GIRO_HEADER);
    expect(aiMock.lastSample).not.toContain('Kontostand');
    expect(result.generatedConfig?.config.detection.headerStartsWith).toBe(GIRO_HEADER);
    expect(result.transactions).toHaveLength(2);
  });

  it('ohne Vorspann bleibt die Probe wie bisher', async () => {
    const { parseFile } = await import('../parsers/parseFile.js');
    await parseFile(Buffer.from(GIRO_PLAIN, 'utf-8'), 'export.csv', undefined, USER);
    expect(aiMock.lastSample).toBe(GIRO_PLAIN);
  });
});
