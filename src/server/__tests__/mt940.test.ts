import { describe, it, expect } from 'vitest';
import { parseMT940 } from '../parsers/mt940Parser.js';
import { categorize } from '../parsers/types.js';

const STATEMENT = [
  ':20:STARTUMS',
  ':25:12345678/0532013000',
  ':28C:0',
  ':60F:C250101EUR1000,00',
  ':61:2501050105D12,99NMSCNONREF',
  // Gläubiger-ID über die Subfeldgrenze ?20/?21 umbrochen
  ':86:105?00Lastschrift?20Netflix Abo CRED+NL12ZZZ12?213456780000 MREF+M1?32NETFLIX INTERNATIONAL',
  ':61:2501060106C200,00NMSCNONREF',
  ':86:166?00Gutschrift?20Rueckzahlung?32Max Mustermann',
  ':62F:C250106EUR1187,01',
  '-',
  '',
].join('\n');

describe('MT940', () => {
  it('liest umbrochene Gläubiger-IDs vollständig', () => {
    const [netflix] = parseMT940(STATEMENT, 'x.sta');
    expect(netflix.creditor_id).toBe('NL12ZZZ123456780000');
  });

  it('berechnet den laufenden Saldo aus dem Anfangssaldo', () => {
    const txs = parseMT940(STATEMENT, 'x.sta');
    expect(txs.map(t => t.balance_after)).toEqual([987.01, 1187.01]);
  });

  it('lässt den Saldo leer, wenn er nicht zum Schlusssaldo passt', () => {
    const txs = parseMT940(STATEMENT.replace(':62F:C250106EUR1187,01', ':62F:C250106EUR999,00'), 'x.sta');
    expect(txs.every(t => t.balance_after === null)).toBe(true);
  });
});

describe('Standardregeln', () => {
  it('kennt keine Kategorien für Sparen und Umbuchung mehr', () => {
    expect(categorize('Lastschrift NETFLIX INTERNATIONAL')).toBe('Abonnements & Streaming');
    expect(categorize('Sparplan ETF World')).toBe('Sonstiges');
    expect(categorize('Umbuchung Tagesgeld')).toBe('Sonstiges');
  });
});
