import type { PartialTheme } from '@nivo/theming';

/**
 * Theme-Farben für Diagramme; dieselben Werte wie die Tokens in styles/globals.css.
 * Chart.js und Nivo zeichnen auf Canvas und können keine CSS-Variablen lesen.
 */
const PAPER = {
  bg: '#f4f6fc',
  surface: '#ffffff',
  surface2: '#e9edf7',
  border: 'rgba(16,23,58,0.12)',
  border2: 'rgba(16,23,58,0.26)',
  text: '#10173a',
  text2: '#4b5478',
  text3: '#5f6789',
  /** Einnahmen, Plus */
  good: '#0f7a2e',
  red: '#c93536',
  blue: '#1f6fd0',
  amber: '#a86500',
  purple: '#6a4ce2',
  /** Neutrales Grau für „Rest“, Durchschnitt und Alltag */
  grey: '#a3aac4',
  /** Gitterlinien */
  grid: 'rgba(16,23,58,0.07)',
  /** Nulllinie */
  zero: 'rgba(16,23,58,0.3)',
  /** Kategorien in fester Reihenfolge; die Reihenfolge hält Nachbarn auch bei Farbfehlsichtigkeit auseinander */
  series: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#6a4ce2', '#ec4647', '#008a17'],
  /** Eine Farbe von wenig nach viel */
  ramp: ['#e9edf7', '#b6d5f8', '#6aabf1', '#257de0', '#0f4a96'],
};

const INK: typeof PAPER = {
  bg: '#10173a',
  surface: '#182052',
  surface2: '#252f68',
  border: 'rgba(255,255,255,0.11)',
  border2: 'rgba(255,255,255,0.24)',
  text: '#f1f3fb',
  text2: '#a9b0d0',
  text3: '#8d94bb',
  good: '#53c556',
  red: '#f47575',
  blue: '#62a8f5',
  amber: '#f0b03a',
  purple: '#a797f5',
  grey: '#5d6791',
  grid: 'rgba(255,255,255,0.07)',
  zero: 'rgba(255,255,255,0.32)',
  series: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#9887ef', '#eb6263', '#0aac23'],
  ramp: ['#252f68', '#0f4a96', '#1b64be', '#338ced', '#9dc8f7'],
};

/** Farben des wirksamen Themes. lib/theme.ts tauscht die Werte beim Wechsel aus; die Seite zeichnet danach neu. */
export const C = { ...PAPER };

export function applyPalette(theme: 'light' | 'dark') {
  Object.assign(C, theme === 'dark' ? INK : PAPER);
}

/** Farbe mit Deckkraft als rgba(); nimmt #rrggbb. */
export function alpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export const FONT = '"Mona Sans Variable", system-ui, sans-serif';

/** Reihenfolge für Kategorien u. Ä. */
export const chartColors = () => C.series;

/** Konten: Blau- und Violetttöne zuerst, damit sie sich von Einnahmen (grün) und Ausgaben (rot) abheben */
export const accountShades = () => [C.series[0], C.series[5], C.series[2], C.series[4], C.series[1], C.series[3]];

export const calendarColors = () => C.ramp;

/** Gemeinsamer Tooltip-Stil für Chart.js */
export const tooltip = () => ({
  backgroundColor: C.surface,
  titleColor: C.text,
  bodyColor: C.text2,
  borderColor: C.border2,
  borderWidth: 1,
  cornerRadius: 10,
  padding: 10,
} as const);

export const nivoTheme = (): PartialTheme => ({
  text: { fontFamily: FONT, fontSize: 12, fill: C.text3 },
  tooltip: {
    container: {
      background: C.surface,
      color: C.text,
      fontSize: 12,
      fontFamily: FONT,
      borderRadius: '10px',
      boxShadow: '0 6px 20px rgba(5,8,30,0.22)',
      padding: '8px 12px',
      border: `1px solid ${C.border2}`,
    },
  },
  labels: { text: { fontFamily: FONT, fontSize: 12, fill: C.text, fontWeight: 600 } },
});
