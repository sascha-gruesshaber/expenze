import { LayoutDashboard, ArrowLeftRight, Upload, Landmark, Tag, BarChart2, MessageCircle, Settings, Sparkles, PiggyBank, Archive } from 'lucide-react';

/**
 * Navigation: am Desktop die Leiste links, am Handy die Tab-Leiste unten. Die Kopfzeile nimmt daraus
 * den Seitentitel. `tab` ist die kurze Beschriftung in der Tab-Leiste; Punkte ohne `tab` stehen am Handy
 * unter „Mehr“.
 */
export const NAV_SECTIONS = [
  {
    label: 'Auswerten',
    items: [
      { to: '/dashboard', icon: LayoutDashboard, label: 'Übersicht', tab: 'Übersicht' },
      { to: '/transactions', icon: ArrowLeftRight, label: 'Buchungen', tab: 'Buchungen' },
      { to: '/analytics', icon: BarChart2, label: 'Analyse', tab: 'Analyse' },
      { to: '/flows', icon: PiggyBank, label: 'Geldflüsse' },
      { to: '/chat', icon: MessageCircle, label: 'KI-Assistent', tab: 'Fragen' },
    ],
  },
  {
    label: 'Verwaltung',
    items: [
      { to: '/accounts', icon: Landmark, label: 'Konten' },
      { to: '/categories', icon: Tag, label: 'Kategorien' },
      { to: '/review', icon: Sparkles, label: 'KI-Vorschläge' },
      { to: '/import', icon: Upload, label: 'Import' },
      { to: '/archive', icon: Archive, label: 'Archiv' },
    ],
  },
  {
    label: 'Einstellungen',
    items: [
      { to: '/settings', icon: Settings, label: 'Einstellungen' },
    ],
  },
] as const;

export type NavItem = (typeof NAV_SECTIONS)[number]['items'][number];
export type NavPath = NavItem['to'];

const ALL_ITEMS: readonly NavItem[] = NAV_SECTIONS.flatMap((s) => s.items as readonly NavItem[]);
/** Die Punkte der Tab-Leiste am Handy, in fester Reihenfolge */
export const TAB_ITEMS = (['/dashboard', '/transactions', '/chat', '/analytics'] as const).map((to) => ALL_ITEMS.find((i) => i.to === to)!);
/** Alles andere steht am Handy unter „Mehr“ */
export const MORE_ITEMS = ALL_ITEMS.filter((i) => !TAB_ITEMS.includes(i));

/** Aktiver Navigationspunkt; „/“ zeigt die Übersicht. */
export const activeNav = (pathname: string): NavPath => (pathname === '/' ? '/dashboard' : pathname) as NavPath;

export function pageTitle(pathname: string): string {
  const path = activeNav(pathname);
  return ALL_ITEMS.find((i) => i.to === path)?.label ?? 'Übersicht';
}

/** Seiten, auf die Zeitraum und Konto keinen Einfluss haben */
export const PAGES_WITHOUT_FILTERS: string[] = ['/import', '/accounts', '/settings', '/chat', '/review'];
