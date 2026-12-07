import { wholeWord as w } from './parsers/types.js';

export interface DefaultCategory {
  name: string;
  type: 'default' | 'fallback';
}

export const DEFAULT_CATEGORIES: DefaultCategory[] = [
  { name: 'Lebensmittel', type: 'default' },
  { name: 'Restaurant & Lieferdienst', type: 'default' },
  { name: 'Drogerie & Körperpflege', type: 'default' },
  { name: 'Haushalt', type: 'default' },
  { name: 'Kleidung & Schuhe', type: 'default' },
  { name: 'Online Shopping', type: 'default' },
  { name: 'Elektronik & Technik', type: 'default' },
  { name: 'Wohnen & Miete', type: 'default' },
  { name: 'Energie & Nebenkosten', type: 'default' },
  { name: 'Telefon & Internet', type: 'default' },
  { name: 'Versicherungen', type: 'default' },
  { name: 'Kredit & Darlehen', type: 'default' },
  { name: 'Bankgebühren', type: 'default' },
  { name: 'Steuern & Abgaben', type: 'default' },
  { name: 'Gesundheit & Apotheke', type: 'default' },
  { name: 'Kraftstoff & Tanken', type: 'default' },
  { name: 'Auto & Werkstatt', type: 'default' },
  { name: 'ÖPNV & Nahverkehr', type: 'default' },
  { name: 'Reisen & Urlaub', type: 'default' },
  { name: 'Freizeit & Unterhaltung', type: 'default' },
  { name: 'Sport & Fitness', type: 'default' },
  { name: 'Abonnements & Streaming', type: 'default' },
  { name: 'Bildung & Bücher', type: 'default' },
  { name: 'Kinder & Familie', type: 'default' },
  { name: 'Haustier', type: 'default' },
  { name: 'Geschenke & Spenden', type: 'default' },
  { name: 'Garten & Haus', type: 'default' },
  { name: 'Kinderbetreuung', type: 'default' },
  { name: 'Gehalt & Lohn', type: 'default' },
  { name: 'Mieteinnahmen', type: 'default' },
  { name: 'Nebeneinkünfte', type: 'default' },
  { name: 'Einspeisung Photovoltaik', type: 'default' },
  { name: 'Bargeldabhebung', type: 'default' },
  { name: 'Sonstiges', type: 'fallback' },
];

export interface DefaultRule {
  pattern: string;
  category: string;
  /** Nur Ausgaben ('debit') oder nur Einnahmen ('credit'); ohne Angabe beides (Erstattungen landen in der Ausgabenkategorie) */
  direction?: 'debit' | 'credit';
}

/**
 * Standardregeln. Kurze Namen stehen in `w(…)` und treffen nur als ganzes Wort: „OBI“ steckt sonst in
 * „Immobilie“, „ARAL“ in einer Bestellnummer. Wörter, die bei Banken die Buchungsart sind („Gutschrift“,
 * „Entgelt“ als Gehalt), taugen nicht als Merkmal einer Kategorie.
 */
export const DEFAULT_RULES: DefaultRule[] = [
  { pattern: `${w('REWE|LIDL|ALDI|NETTO|PENNY|NORMA')}|KAUFLAND|EDEKA`, category: 'Lebensmittel' },
  { pattern: 'MH MULLER|MUELLER HANDELS|ROSSMANN|DM-DROGERIE|DM FIL', category: 'Drogerie & Körperpflege' },
  { pattern: 'FRESSNAPF|Tierhandlung|ZOOPLUS|Futterhaus', category: 'Haustier' },
  { pattern: `${w('VPV|HUK|ARAG|AXA|ERGO')}|VERSICHERUNG|ALLIANZ`, category: 'Versicherungen' },
  { pattern: 'LECHWERKE|LEW Verteilnetz|energie schwaben|GAS Abschlag|Stadtwerke|Abfallentsorgung|Müllabfuhr|Abfallwirtschaft|Wertstoffhof|Wasserkosten|Abwasser|Zweckverband|Stadtentwässerung|Wasserversorgung|Wasserzweck', category: 'Energie & Nebenkosten', direction: 'debit' },
  { pattern: 'PHOTOVOLTAIK|Einspeisung', category: 'Einspeisung Photovoltaik', direction: 'credit' },
  { pattern: `TELEKOM|VODAFONE|${w('O2')}|INTERNET|1&1`, category: 'Telefon & Internet' },
  { pattern: `APOTHEKE|${w('ARZT|KLINIK')}|KRANKENHAUS|ZAHNARZT|OPTIKER`, category: 'Gesundheit & Apotheke' },
  { pattern: `Grundsteuer|Gemeindekasse|Stadtkasse|Finanzamt|${w('GEZ')}|Rundfunk`, category: 'Steuern & Abgaben' },
  { pattern: 'Teilzahlung Darlehen|Darlehen', category: 'Kredit & Darlehen', direction: 'debit' },
  { pattern: `AMAZON|ZALANDO|${w('EBAY|OTTO|TEMU|SHEIN')}`, category: 'Online Shopping' },
  { pattern: `TANKSTELLE|${w('ARAL|SHELL|BP|ESSO|JET|TOTAL')}`, category: 'Kraftstoff & Tanken' },
  { pattern: `Deutsche Bahn|DB Vertrieb|FLIXBUS|${w('MVV')}|ÖPNV|Nahverkehr`, category: 'ÖPNV & Nahverkehr' },
  { pattern: `LUFTHANSA|BOOKING|AIRBNB|Hotel|${w('FLUG|TAXI|UBER')}`, category: 'Reisen & Urlaub' },
  { pattern: 'Kontoführung|Kontoentgelt|Entgelt|Abschluss', category: 'Bankgebühren', direction: 'debit' },
  { pattern: 'LIEFERANDO|PIZZA|MCDONALDS|BURGER KING|SUBWAY|STARBUCKS|RESTAURANT|IMBISS', category: 'Restaurant & Lieferdienst' },
  { pattern: 'SPOTIFY|NETFLIX|DISNEY|APPLE\\.COM|GOOGLE \\*|DAZN|YOUTUBE', category: 'Abonnements & Streaming' },
  { pattern: 'PAYPAL', category: 'Online Shopping' },
  { pattern: 'Miete|Kaltmiete|Warmmiete|Mietvertrag', category: 'Wohnen & Miete', direction: 'debit' },
  { pattern: `GEHALT|Bezüge|${w('LOHN')}`, category: 'Gehalt & Lohn', direction: 'credit' },
  { pattern: `Geldautomat|Abhebung|${w('ATM')}`, category: 'Bargeldabhebung', direction: 'debit' },
  { pattern: `Werkstatt|Reparatur Auto|${w('TÜV|ADAC|KFZ')}`, category: 'Auto & Werkstatt' },
  { pattern: `FITNESSSTUDIO|MCFIT|Sportverein|${w('GYM|FITX')}`, category: 'Sport & Fitness' },
  { pattern: `THEATER|KONZERT|EVENTIM|TICKETMASTER|${w('KINO')}`, category: 'Freizeit & Unterhaltung' },
  { pattern: `H&M|C&A|PRIMARK|DEICHMANN|SCHUH|${w('ZARA')}`, category: 'Kleidung & Schuhe' },
  { pattern: 'Miete|Kaltmiete|Warmmiete|Mietzahlung|Mieteingang|Mietüberweisung', category: 'Mieteinnahmen', direction: 'credit' },
  { pattern: `HORNBACH|BAUHAUS|BAYWA|Gartencenter|DEHNER|Baumarkt|HAGEBAU|${w('OBI|TOOM')}`, category: 'Garten & Haus' },
  { pattern: `Kindergarten|Kinderbetreuung|Kindertagesstätte|Tagesmutter|${w('KITA|Hort|Krippe')}`, category: 'Kinderbetreuung' },
];

const byCategory = (category: string) => {
  const { pattern, direction } = DEFAULT_RULES.find(r => r.category === category)!;
  return { pattern, direction };
};

/**
 * Standardregeln früherer Versionen, die es so nicht mehr gibt: altes Muster → neue Regel, oder null, wenn
 * die Regel entfällt. Umgestellt wird nur, was der Nutzer nicht verändert hat; die Kategorie der Regel bleibt,
 * wie sie bei ihm heißt (er kann sie umbenannt haben).
 */
export const REPLACED_DEFAULT_RULES: Record<string, { pattern: string; direction?: 'debit' | 'credit' } | null> = {
  // „Gutschrift“ ist die Buchungsart jeder eingehenden Überweisung, und eine Erstattung ist keine Nebeneinkunft
  'Rückerstattung|Erstattung|Gutschrift|Rückvergütung': null,
  // Überweisungen aufs gemeinsame Konto sind Umbuchungen oder Beiträge, keine Ausgabe für den Haushalt
  'Haushaltsgeld|Haushaltskonto': null,
  'REWE|LIDL|ALDI|NETTO|KAUFLAND|EDEKA|PENNY|NORMA': byCategory('Lebensmittel'),
  'MH MULLER|MUELLER|ROSSMANN|DM-DROGERIE|DM FIL': byCategory('Drogerie & Körperpflege'),
  'VPV|VERSICHERUNG|ALLIANZ|HUK|ARAG|AXA|ERGO': byCategory('Versicherungen'),
  'TELEKOM|VODAFONE|O2 |INTERNET|1&1': byCategory('Telefon & Internet'),
  'APOTHEKE|ARZT|KRANKENHAUS|KLINIK|ZAHNARZT|OPTIKER': byCategory('Gesundheit & Apotheke'),
  'Grundsteuer|Gemeindekasse|Stadtkasse|Finanzamt|GEZ|Rundfunk': byCategory('Steuern & Abgaben'),
  'AMAZON|EBAY|ZALANDO|OTTO|TEMU|SHEIN': DEFAULT_RULES.find(r => r.pattern.startsWith('AMAZON'))!,
  'TANKSTELLE|ARAL|SHELL|BP|ESSO|JET |TOTAL': byCategory('Kraftstoff & Tanken'),
  'BAHN|DB Vertrieb|FLIXBUS|MVV|ÖPNV|Nahverkehr': byCategory('ÖPNV & Nahverkehr'),
  'FLUG|LUFTHANSA|TAXI|UBER|BOOKING|AIRBNB|Hotel': byCategory('Reisen & Urlaub'),
  'Kontoführung|Abschluss': byCategory('Bankgebühren'),
  'GEHALT|LOHN|Bezüge|Entgelt': byCategory('Gehalt & Lohn'),
  'Geldautomat|Abhebung|ATM': byCategory('Bargeldabhebung'),
  'TÜV|ADAC|Werkstatt|KFZ|Reparatur Auto': byCategory('Auto & Werkstatt'),
  'FITNESSSTUDIO|GYM|MCFIT|FITX|Sportverein': byCategory('Sport & Fitness'),
  'KINO|THEATER|KONZERT|EVENTIM|TICKETMASTER': byCategory('Freizeit & Unterhaltung'),
  'H&M|ZARA|C&A|PRIMARK|DEICHMANN|SCHUH': byCategory('Kleidung & Schuhe'),
  'Mietzahlung|Mieteingang|Mieter|Mietüberweisung': byCategory('Mieteinnahmen'),
  'OBI|HORNBACH|BAUHAUS|TOOM|BAYWA|Gartencenter|DEHNER|Baumarkt|HAGEBAU': byCategory('Garten & Haus'),
  'KITA|Kindergarten|Kinderbetreuung|Kindertagesstätte|Tagesmutter|Hort|Krippe': byCategory('Kinderbetreuung'),
};
