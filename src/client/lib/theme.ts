import { useSyncExternalStore } from 'react';
import { applyPalette } from './colors';

/** Gewähltes Theme: dem System folgen, immer Papier (hell) oder immer Tinte (dunkel). */
export type ThemePref = 'system' | 'light' | 'dark';
export type Theme = 'light' | 'dark';

/** Derselbe Schlüssel steht im Skript in index.html, das das Theme vor dem ersten Bild setzt. */
const KEY = 'expenze-theme';
const THEME_COLOR: Record<Theme, string> = { light: '#f4f6fc', dark: '#10173a' };

const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    // Speicher gesperrt (privates Fenster): dem System folgen
    return 'system';
  }
}

let pref: ThemePref = readPref();
const resolve = (p: ThemePref): Theme => (p === 'system' ? (systemDark.matches ? 'dark' : 'light') : p);
let snapshot = { pref, theme: resolve(pref) };

function apply() {
  const theme = resolve(pref);
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme]);
  applyPalette(theme);
  if (snapshot.pref !== pref || snapshot.theme !== theme) snapshot = { pref, theme };
  listeners.forEach((l) => l());
}

export function setThemePref(next: ThemePref) {
  pref = next;
  try {
    if (next === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
  } catch {
    // Ohne Speicher gilt die Wahl bis zum Neuladen
  }
  apply();
}

systemDark.addEventListener('change', () => { if (pref === 'system') apply(); });
// Ein anderer Tab hat das Theme geändert
window.addEventListener('storage', (e) => {
  if (e.key !== KEY) return;
  pref = readPref();
  apply();
});
apply();

function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** Gewähltes und wirksames Theme; Komponenten zeichnen bei einem Wechsel neu. */
export function useTheme() {
  return useSyncExternalStore(subscribe, () => snapshot);
}

/**
 * Für Komponenten, die Farben aus `C` (lib/colors.ts) lesen: Diagramme zeichnen auf Canvas und folgen den
 * CSS-Variablen nicht von selbst. Der Aufruf lässt die Komponente beim Theme-Wechsel neu zeichnen; das Theme
 * gehört außerdem in die Abhängigkeiten von `useMemo`, wenn darin Farben stehen.
 */
export function useChartTheme(): Theme {
  return useTheme().theme;
}
