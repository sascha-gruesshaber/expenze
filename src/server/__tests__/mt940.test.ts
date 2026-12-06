import { describe, it, expect } from 'vitest';
import { parseMT940 } from '../parsers/mt940Parser.js';
import { categorize, parseWarnings } from '../parsers/types.js';
import { parseCAMT052 } from '../parsers/camt052Parser.js';
import { decodeBuffer, parseCsvAmount, parseCsvDate, stripCsvPreamble } from '../parsers/csvUtils.js';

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

describe('MT940: Stornos, Buchungsschlüssel, Gegenkonto', () => {
  const lines = (entries: string[]) => [':20:X', ':25:12345678/0532013000', ':28C:0', ':60F:C250101EUR1000,00', ...entries, '-', ''].join('\n');

  it('liest IBAN, BIC/IBAN und angehängte Währung aus :25:', () => {
    const iban = 'DE89370400440532013000';
    for (const line of [`${iban}EUR`, iban, `COBADEFFXXX/${iban}`]) {
      const [tx] = parseMT940(STATEMENT.replace('12345678/0532013000', line), 'x.sta');
      expect(tx).toMatchObject({ iban, account_number: '532013000' });
    }
    const [plain] = parseMT940(STATEMENT.replace('0532013000', '0532013000EUR'), 'x.sta');
    expect(plain).toMatchObject({ iban: null, account_number: '532013000' });
  });

  it('hängt Hinweise nach dem Schlusssaldo nicht an die letzte Buchung und liest freien Text als Zweck', () => {
    const text = [
      ':20:STARTUMS', ':25:12345678/0532013000', ':28C:0', ':60F:C250101USD100,00',
      ':61:2501050105D12,99NMSCNONREF', ':86:Kartenzahlung Baeckerei Mueller Filiale 12',
      ':61:2501060106C5,00NMSCNONREF', ':86:166?00GUTSCHRIFT?20Erstattung?32Max Mustermann',
      ':62F:C250106USD92,01', ':86:Info an Kontoinhaber', '-',
    ].join('\r\n');
    const [card, refund] = parseMT940(text, 'x.sta');
    expect(card).toMatchObject({ purpose: 'Kartenzahlung Baeckerei Mueller Filiale 12', counterparty: '', currency: 'USD' });
    expect(refund).toMatchObject({ counterparty: 'Max Mustermann', purpose: 'Erstattung', balance_after: 92.01 });
  });

  it('meldet, wenn der Saldo nicht aufgeht oder eine Buchungszeile nicht lesbar ist', () => {
    const broken = STATEMENT.replace(':61:2501060106C200,00NMSCNONREF', ':61:kaputt');
    const txs = parseMT940(broken, 'x.sta');
    expect(txs).toHaveLength(1);
    expect(parseWarnings.get(txs)).toMatch(/nicht lesbar/);
    expect(parseWarnings.get(txs)).toMatch(/1187\.01/);
    expect(parseWarnings.get(parseMT940(STATEMENT, 'x.sta'))).toBeUndefined();
  });

  it('bucht RC als Abgang und RD als Zugang', () => {
    const txs = parseMT940(lines([
      ':61:2501050105RD50,00NMSCNONREF', ':86:109?00Storno Lastschrift?32Stadtwerke',
      ':61:2501060106RC20,00NMSCNONREF', ':86:166?00Storno Gutschrift?32Max',
      ':62F:C250106EUR1030,00',
    ]), 'x.sta');
    expect(txs.map(t => t.direction)).toEqual(['credit', 'debit']);
    expect(txs.map(t => t.balance_after)).toEqual([1050, 1030]);
  });

  it('liest Zeilen mit Ziffern im Buchungsschlüssel und das Gegenkonto aus ?30/?31', () => {
    const txs = parseMT940(lines([
      ':61:2501050105D12,99N051NONREF',
      ':86:105?00Lastschrift?20Abo?30COBADEFFXXX?31DE89370400440532013000?32NETFLIX',
    ]), 'x.sta');
    expect(txs).toHaveLength(1);
    expect(txs[0]).toMatchObject({ amount: 12.99, counterparty_iban: 'DE89370400440532013000', counterparty_bic: 'COBADEFFXXX' });
  });
});

describe('CSV-Beträge und -Daten', () => {
  it('liest deutsche und englische Schreibweisen', () => {
    const cases: [string, number, string][] = [
      ['-77,76 €', 77.76, 'debit'], ['1.234,56', 1234.56, 'credit'], ['1.200', 1200, 'credit'],
      ['-12.5', 12.5, 'debit'], ['12.50', 12.5, 'credit'], ['-1,234.56', 1234.56, 'debit'],
      ['12,50-', 12.5, 'debit'], ['−14,99', 14.99, 'debit'], ['16,70 S', 16.7, 'debit'], ['16,70 H', 16.7, 'credit'],
    ];
    for (const [input, amount, direction] of cases) expect(parseCsvAmount(input), input).toEqual({ amount, direction });
    expect(parseCsvAmount('').amount).toBeNaN();
    expect(parseCsvAmount('n/a').amount).toBeNaN();
  });

  it('versteht kurze Jahre und ISO-Datum', () => {
    expect(parseCsvDate('15.01.2025')).toBe('2025-01-15');
    expect(parseCsvDate('5.3.24')).toBe('2024-03-05');
    expect(parseCsvDate('2025-01-15')).toBe('2025-01-15');
    expect(parseCsvDate('2025-01-15T10:00:00')).toBe('2025-01-15');
    expect(parseCsvDate('morgen')).toBeNull();
  });
});

describe('CAMT.052', () => {
  const entry = (extra: string, name: string) => `<Ntry><Amt Ccy="EUR">10.00</Amt><CdtDbtInd>DBIT</CdtDbtInd>${extra}
    <NtryDtls><TxDtls><RltdPties><Cdtr><Nm>${name}</Nm></Cdtr></RltdPties><RmtInf><Ustrd>Einkauf</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>`;
  const xml = `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.052.001.08"><BkToCstmrAcctRpt><Rpt>
    <Acct><Id><IBAN>DE89370400440532013000</IBAN></Id><Ccy>EUR</Ccy></Acct>
    ${entry('<Sts><Cd>BOOK</Cd></Sts><BookgDt><DtTm>2025-01-15T09:30:00</DtTm></BookgDt>', 'H&amp;M')}
    ${entry('<Sts>PDNG</Sts><BookgDt><Dt>2025-01-16</Dt></BookgDt>', 'Vorgemerkt')}
  </Rpt></BkToCstmrAcctRpt></Document>`;

  it('überspringt vorgemerkte Umsätze, löst Entities auf und liest Datum mit Uhrzeit', () => {
    const txs = parseCAMT052(xml, 'x.xml');
    expect(txs).toHaveLength(1);
    expect(txs[0]).toMatchObject({ counterparty: 'H&M', bu_date: '2025-01-15' });
  });
});

describe('Standardregeln', () => {
  it('CAMT: Saldo mit CdOrPrtry, Präfix, CDATA und absteigender Reihenfolge', () => {
    const ntry = (day: string, amt: string, ind: string, text: string) =>
      `<c:Ntry><c:Amt Ccy="EUR">${amt}</c:Amt><c:CdtDbtInd>${ind}</c:CdtDbtInd><c:BookgDt><c:Dt>2025-01-${day}</c:Dt></c:BookgDt>` +
      `<c:NtryDtls><c:TxDtls><c:RmtInf><c:Ustrd>${text}</c:Ustrd></c:RmtInf></c:TxDtls></c:NtryDtls></c:Ntry>`;
    const bal = (code: string, amt: string) =>
      `<c:Bal><c:Tp><c:CdOrPrtry><c:Cd>${code}</c:Cd></c:CdOrPrtry></c:Tp><c:CdtLine><c:Amt Ccy="EUR">5000</c:Amt></c:CdtLine><c:Amt Ccy="EUR">${amt}</c:Amt><c:CdtDbtInd>CRDT</c:CdtDbtInd></c:Bal>`;
    const xml = `<c:Document xmlns:c="urn:iso:std:iso:20022:tech:xsd:camt.052.001.02"><c:BkToCstmrAcctRpt><c:Rpt><c:Acct><c:Id><c:IBAN>DE89370400440532013000</c:IBAN></c:Id></c:Acct>` +
      bal('OPBD', '100.00') + bal('CLBD', '90.00') +
      ntry('06', '20.00', 'CRDT', '<![CDATA[A&B]]>') + ntry('05', '30.00', 'DBIT', 'Kleid H&amp;M') +
      `</c:Rpt></c:BkToCstmrAcctRpt></c:Document>`;
    const txs = parseCAMT052(xml, 'x.xml');
    expect(txs.map(t => [t.bu_date, t.purpose, t.balance_after])).toEqual([['2025-01-06', 'A&B', 90], ['2025-01-05', 'Kleid H&M', 70]]);
    expect(parseWarnings.get(parseCAMT052(xml.replace('90.00', '95.00'), 'x.xml'))).toMatch(/95\.00/);
  });

  it('lehnt Kalenderdaten ab, die es nicht gibt, liest Windows-1252 und überspringt den Vorspann', () => {
    expect(parseCsvDate('32.13.2025')).toBeNull();
    expect(parseCsvDate('29.02.2025')).toBeNull();
    expect(parseCsvDate('29.02.2024')).toBe('2024-02-29');
    expect(decodeBuffer(Buffer.from([0x2d, 0x31, 0x32, 0x2c, 0x35, 0x30, 0x20, 0x80, 0xe4]))).toBe('-12,50 €ä');
    const csv = ['Umsatzanzeige;Datei erstellt am: 01.02.2025', 'IBAN;DE89', '', 'Buchung;Valuta;Auftraggeber;Betrag', '01.01.2025;01.01.2025;REWE;-1,00'].join('\n');
    expect(stripCsvPreamble(csv).split('\n')[0]).toBe('Buchung;Valuta;Auftraggeber;Betrag');
    expect(stripCsvPreamble('a;b;c;d\n1;2;3;4')).toBe('a;b;c;d\n1;2;3;4');
  });

  it('kennt keine Kategorien für Sparen und Umbuchung mehr', () => {
    expect(categorize('Lastschrift NETFLIX INTERNATIONAL')).toBe('Abonnements & Streaming');
    expect(categorize('Sparplan ETF World')).toBe('Sonstiges');
    expect(categorize('Umbuchung Tagesgeld')).toBe('Sonstiges');
  });
});
