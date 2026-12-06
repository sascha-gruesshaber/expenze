import type { PartialTheme } from '@nivo/theming';

/** Theme-Farben für Diagramme; dieselben Werte wie die Tokens in styles/globals.css. */
export const C = {
  bg: '#f7f6f3',
  surface: '#ffffff',
  surface2: '#f0efeb',
  border: '#e5e3dc',
  border2: '#d4d2cb',
  text: '#1c1917',
  text2: '#625b56',
  text3: '#7f7872',
  accent: '#0d9373',
  red: '#dc5944',
  blue: '#4a7ae5',
  amber: '#d4930d',
  purple: '#7c5cdb',
  /** Neutrales Grau für „Rest“, Durchschnitt und Alltag */
  grey: '#a8a29e',
} as const;

/** Hex-Farbe mit Deckkraft als rgba(). */
export function alpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export const GRID = 'rgba(0,0,0,0.04)';
export const FONT = '"DM Sans", system-ui, sans-serif';

/** Reihenfolge für Kategorien u. Ä. */
export const CHART_COLORS = [
  C.accent, C.blue, C.red, C.amber, C.purple,
  '#e07b53', '#3ba0a8', '#a85c9e', '#6b9e42', '#c7633d',
];

/** Konten: Blau- und Violetttöne, damit sie sich von Einnahmen (grün) und Ausgaben (rot) abheben */
export const ACCOUNT_SHADES = [C.blue, C.purple, '#3ba0a8', '#a85c9e', '#6b8fe8', '#9c86e3'];

export const CALENDAR_COLORS = [C.surface2, '#b8e6d9', '#6fcfb5', '#34b893', C.accent];

/** Gemeinsamer Tooltip-Stil für Chart.js */
export const TOOLTIP = {
  backgroundColor: C.surface,
  titleColor: C.text,
  bodyColor: C.text2,
  borderColor: C.border,
  borderWidth: 1,
  cornerRadius: 10,
  padding: 10,
} as const;

export const nivoTheme: PartialTheme = {
  text: { fontFamily: FONT, fontSize: 12, fill: C.text3 },
  tooltip: {
    container: {
      background: C.surface,
      color: C.text,
      fontSize: 12,
      fontFamily: FONT,
      borderRadius: '10px',
      boxShadow: '0 4px 12px rgba(0,0,0,0.08), 0 1px 3px rgba(0,0,0,0.04)',
      padding: '8px 12px',
      border: `1px solid ${C.border}`,
    },
  },
  labels: { text: { fontFamily: FONT, fontSize: 12, fill: C.text, fontWeight: 600 } },
};
