/**
 * Shared CSV utilities for all bank CSV parsers.
 */

/** Count occurrences of a character in a string */
function countChar(str: string, ch: string): number {
  let n = 0;
  for (let i = 0; i < str.length; i++) if (str[i] === ch) n++;
  return n;
}

/** Detect delimiter by counting `;` vs `,` in the header line */
export function detectDelimiter(headerLine: string): string {
  return countChar(headerLine, ';') >= countChar(headerLine, ',') ? ';' : ',';
}

/**
 * Minimal RFC 4180 CSV parser that handles quoted fields.
 * Returns array of rows, each row an array of field strings.
 */
export function parseCSVRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  const len = text.length;
  let i = 0;

  while (i < len) {
    const row: string[] = [];
    while (i < len) {
      if (text[i] === '"') {
        // Quoted field
        i++; // skip opening quote
        let field = '';
        while (i < len) {
          if (text[i] === '"') {
            if (i + 1 < len && text[i + 1] === '"') {
              field += '"';
              i += 2;
            } else {
              i++; // skip closing quote
              break;
            }
          } else {
            field += text[i];
            i++;
          }
        }
        row.push(field);
        // Skip delimiter or line ending
        if (i < len && text[i] === delimiter) {
          i++;
        } else if (i < len && text[i] === '\r') {
          i++;
          if (i < len && text[i] === '\n') i++;
          break;
        } else if (i < len && text[i] === '\n') {
          i++;
          break;
        }
      } else {
        // Unquoted field
        let field = '';
        while (i < len && text[i] !== delimiter && text[i] !== '\r' && text[i] !== '\n') {
          field += text[i];
          i++;
        }
        row.push(field);
        if (i < len && text[i] === delimiter) {
          i++;
        } else {
          if (i < len && text[i] === '\r') i++;
          if (i < len && text[i] === '\n') i++;
          break;
        }
      }
    }
    // Skip empty trailing rows
    if (row.length > 0 && !(row.length === 1 && row[0] === '')) {
      rows.push(row);
    }
  }
  return rows;
}

/**
 * Wie viele Zeilen am Dateianfang nach der Kopfzeile durchsucht werden. Manche Banken
 * (DKB, Sparkasse, Visa-Kreditkarten) schreiben vor die Kopfzeile einen Vorspann mit
 * Kontoinfo, Zeitraum und Leerzeilen; der ist immer kurz.
 */
export const HEADER_SCAN_LINES = 30;

/** Zeile für den Kopfzeilen-Vergleich: ohne BOM und Rand-Leerraum. */
export function normalizeHeaderLine(line: string): string {
  return line.replace(/^\uFEFF/, '').trim();
}

/** Die ersten Zeilen des Texts, in denen die Kopfzeile stehen kann. */
export function headerCandidateLines(text: string): string[] {
  return text.split(/\r?\n/, HEADER_SCAN_LINES);
}

/**
 * Index der ersten Zeile, die dem Erkennungsmerkmal einer Vorlage entspricht
 * (`exact`: ganze Zeile gleich, `prefix`: Zeile beginnt damit), oder -1.
 */
export function findHeaderLineIndex(text: string, detector: string, mode: 'exact' | 'prefix'): number {
  const det = normalizeHeaderLine(detector);
  if (!det) return -1;
  const lines = headerCandidateLines(text);
  for (let i = 0; i < lines.length; i++) {
    const line = normalizeHeaderLine(lines[i]);
    if (mode === 'exact' ? line === det : line.startsWith(det)) return i;
  }
  return -1;
}

const DATE_LIKE = /^\d{1,4}[.\-/]\d{1,2}[.\-/]\d{2,4}/;
const AMOUNT_LIKE = /^[-+−]?\d[\d.,]*\s*(€|EUR)?[-+]?$/i;

/**
 * Kopfzeile ohne Vorlage schätzen (für die KI-Erkennung unbekannter CSVs).
 * Die Kopfzeile ist die erste Zeile, die so viele Spalten hat wie die meisten
 * Datenzeilen (mindestens 3) und keine Datums- oder Betragswerte enthält.
 * Vorspann-Zeilen wie `Kontonummer:;DE00…;` haben weniger Spalten.
 * Gibt 0 zurück, wenn nichts Besseres gefunden wird.
 */
export function guessHeaderLineIndex(text: string): number {
  const lines = headerCandidateLines(text);
  const nonEmpty = lines.filter(l => normalizeHeaderLine(l));
  if (nonEmpty.length === 0) return 0;
  const delimiter = detectDelimiter(nonEmpty.join('\n'));
  const cells = lines.map(l => (normalizeHeaderLine(l) ? parseCSVRows(normalizeHeaderLine(l), delimiter)[0] ?? [] : []));
  // Spaltenzahl ohne leere Zellen am Zeilenende (manche Exporte hängen ein `;` an)
  const width = (row: string[]) => {
    let n = row.length;
    while (n > 0 && !row[n - 1].trim()) n--;
    return n;
  };

  const counts = new Map<number, number>();
  for (const row of cells) {
    const w = width(row);
    if (w >= 3) counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  if (counts.size === 0) return 0;
  // Häufigste Spaltenzahl; bei Gleichstand die breitere (Datenzeilen sind breiter als Vorspann)
  const [dataWidth] = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];

  for (let i = 0; i < cells.length; i++) {
    const row = cells[i];
    if (width(row) !== dataWidth) continue;
    const filled = row.map(c => c.trim()).filter(Boolean);
    if (filled.some(c => DATE_LIKE.test(c) || AMOUNT_LIKE.test(c))) continue;
    return i;
  }
  return 0;
}

/** Text ab Zeile `index` (Zeilenumbrüche bleiben erhalten). */
export function sliceFromLine(text: string, index: number): string {
  if (index <= 0) return text;
  let pos = 0;
  for (let i = 0; i < index; i++) {
    const nl = text.indexOf('\n', pos);
    if (nl < 0) return '';
    pos = nl + 1;
  }
  return text.slice(pos);
}

/** Parse DD.MM.YYYY → YYYY-MM-DD */
export function parseCsvDate(dateStr: string): string | null {
  const s = dateStr.trim();
  // TT.MM.JJJJ, T.M.JJJJ, TT.MM.JJ
  const de = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})$/);
  if (de) {
    const year = de[3].length === 4 ? de[3] : String((parseInt(de[3]) >= 70 ? 1900 : 2000) + parseInt(de[3]));
    return validDate(`${year}-${de[2].padStart(2, '0')}-${de[1].padStart(2, '0')}`);
  }
  // ISO: JJJJ-MM-TT, auch mit Uhrzeit
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/);
  return iso ? validDate(`${iso[1]}-${iso[2]}-${iso[3]}`) : null;
}

/** JJJJ-MM-TT nur, wenn es den Tag im Kalender gibt („2025-02-30“ → null). */
export function validDate(iso: string): string | null {
  const d = new Date(`${iso}T00:00:00Z`);
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

/**
 * Manche Banken (z. B. ING, DKB) stellen der Tabelle Zeilen mit Kontoangaben voran. Liefert den Text ab
 * der Kopfzeile: der ersten Zeile mit mindestens vier Spalten. Dateien, die schon mit einer Tabellenzeile
 * beginnen, bleiben unverändert.
 */
export function stripCsvPreamble(text: string): string {
  const lines = text.split(/\r?\n/);
  const columns = (line: string) => Math.max(countChar(line, ';'), countChar(line, ',')) + 1;
  if (!lines.length || columns(lines[0]) >= 3) return text;
  const start = lines.slice(0, 40).findIndex(l => columns(l) >= 4);
  return start > 0 ? lines.slice(start).join('\n') : text;
}

/**
 * Betrag aus einer CSV-Zelle → { amount, direction }. amount ist NaN, wenn nichts Lesbares drinsteht.
 * Versteht: "-77,76 €", "1.234,56", "1.200" (Tausenderpunkt), "-14.99" und "1,234.56" (Dezimalpunkt),
 * nachgestelltes Minus "77,76-", Unicode-Minus und Soll/Haben-Kennzeichen "16,70 S".
 */
export function parseCsvAmount(amountStr: string): { amount: number; direction: 'credit' | 'debit' } {
  let s = amountStr.replace(/[€\s\u00a0]/g, '').replace(/EUR/i, '').replace(/[−–]/g, '-');
  let negative = false;
  const sh = s.match(/^(.*\d)([SH])$/i);
  if (sh) { s = sh[1]; negative = sh[2].toUpperCase() === 'S'; }
  if (/[-+]$/.test(s)) { negative = negative || s.endsWith('-'); s = s.slice(0, -1); }
  if (/^[-+]/.test(s)) { negative = negative || s.startsWith('-'); s = s.slice(1); }
  const comma = s.lastIndexOf(',');
  const dot = s.lastIndexOf('.');
  let abs: string;
  if (comma >= 0 && dot >= 0) {
    // Beide Zeichen: das letzte ist der Dezimaltrenner
    abs = comma > dot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (comma >= 0) {
    abs = s.replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    abs = s.replace(/\./g, ''); // 1.200 = Tausenderpunkt
  } else {
    abs = s; // 12.50 = Dezimalpunkt
  }
  const amount = /^\d*\.?\d+$/.test(abs) ? parseFloat(abs) : NaN;
  return { amount, direction: negative ? 'debit' : 'credit' };
}

/**
 * Decode a Buffer to string, handling BOM and encoding.
 * Tries UTF-8 first, falls back to Latin-1 if replacement chars found.
 */
export function decodeBuffer(buffer: Buffer): string {
  let text = buffer.toString('utf-8');
  // Strip BOM
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  // If UTF-8 decoding produced replacement characters, try Latin-1
  if (text.includes('\uFFFD')) {
    // Windows-1252 statt Latin-1: Dort liegen € und typografische Zeichen auf 0x80–0x9F
    text = new TextDecoder('windows-1252').decode(buffer);
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  }
  return text;
}
