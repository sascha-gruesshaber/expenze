/** Wer die Kategorie einer Buchung gesetzt hat (transactions.category_source) */
export const CATEGORY_SOURCE_LABELS: Record<string, string> = {
  user: 'Von dir',
  ai: 'Von der KI',
  rule: 'Durch Regel',
  import: 'Aus dem Kontoauszug',
  none: 'Herkunft unbekannt',
};

/** Feld, das eine Kategorie-Regel prüft */
export const MATCH_FIELD_LABELS: Record<string, string> = {
  description: 'Beschreibung',
  counterparty: 'Empfänger',
  both: 'Empfänger oder Beschreibung',
  counterparty_iban: 'IBAN des Empfängers',
  creditor_id: 'Gläubiger-ID',
};

/** Für welche Buchungen eine Regel gilt ('' = beide Richtungen) */
export const RULE_DIRECTION_LABELS: Record<string, string> = {
  '': 'Ausgaben und Einnahmen',
  debit: 'Nur Ausgaben',
  credit: 'Nur Einnahmen',
};

/** Art des Vergleichs einer Regel; `verb` für Sätze wie „Empfänger enthält „REWE““ */
export const MATCH_TYPE_LABELS: Record<string, { label: string; verb: string }> = {
  keyword: { label: 'Stichwort', verb: 'enthält' },
  exact: { label: 'Exakt', verb: 'ist genau' },
  regex: { label: 'Regex', verb: 'passt auf' },
};
