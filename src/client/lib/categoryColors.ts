import type { CategoryMonthStat } from '../api/hooks';

const SLOTS = 7;
export const REST_COLOR = 'var(--color-cat-rest)';

export interface CategoryColor {
  /** Farbe der Fläche oder des Punkts */
  fill: string;
  /** Schrift auf der Fläche */
  on: string;
}

const REST: CategoryColor = { fill: REST_COLOR, on: 'var(--color-on-cat-rest)' };

/**
 * Feste Farbe je Kategorie für die Übersicht. Die sieben Kategorien mit den höchsten üblichen Ausgaben
 * bekommen eine der Kategoriefarben, alle anderen das Grau des Rests. Die Reihenfolge richtet sich nach
 * dem Schnitt der Vormonate und nicht nach dem laufenden Monat, damit eine Kategorie ihre Farbe behält,
 * wenn sich im Monat die Rangfolge ändert.
 */
export function categoryColors(categories: CategoryMonthStat[]): (category: string | null | undefined) => CategoryColor {
  const ranked = [...categories]
    .filter((c) => c.avg > 0 || c.spent > 0)
    .sort((a, b) => b.avg - a.avg || b.spent - a.spent || a.category.localeCompare(b.category, 'de'));
  const map = new Map<string, CategoryColor>();
  ranked.slice(0, SLOTS).forEach((c, i) => {
    map.set(c.category, { fill: `var(--color-cat-${i + 1})`, on: `var(--color-on-cat-${i + 1}, var(--color-on-cat))` });
  });
  return (category) => (category && map.get(category)) || REST;
}
