import { LayoutDashboard, ArrowLeftRight, Upload, Landmark, Tag, BarChart2, MessageCircle, Settings, Sparkles, PiggyBank, Archive } from 'lucide-react';

/** Navigation der Seitenleiste; die Kopfzeile nimmt daraus den Seitentitel. */
export const NAV_SECTIONS = [
  {
    label: 'Auswerten',
    items: [
      { to: '/dashboard', icon: LayoutDashboard, label: 'Übersicht' },
      { to: '/analytics', icon: BarChart2, label: 'Analyse' },
      { to: '/flows', icon: PiggyBank, label: 'Geldflüsse' },
      { to: '/chat', icon: MessageCircle, label: 'KI-Assistent' },
    ],
  },
  {
    label: 'Verwaltung',
    items: [
      { to: '/transactions', icon: ArrowLeftRight, label: 'Buchungen' },
      { to: '/accounts', icon: Landmark, label: 'Konten' },
      { to: '/categories', icon: Tag, label: 'Kategorien' },
      { to: '/review', icon: Sparkles, label: 'KI-Vorschläge' },
      { to: '/import', icon: Upload, label: 'Import' },
      { to: '/archive', icon: Archive, label: 'Archiv' },
      { to: '/settings', icon: Settings, label: 'Einstellungen' },
    ],
  },
] as const;

export type NavPath = (typeof NAV_SECTIONS)[number]['items'][number]['to'];

/** Aktiver Navigationspunkt; „/“ zeigt die Übersicht. */
export const activeNav = (pathname: string): NavPath => (pathname === '/' ? '/dashboard' : pathname) as NavPath;

export function pageTitle(pathname: string): string {
  const path = activeNav(pathname);
  for (const s of NAV_SECTIONS) for (const i of s.items) if (i.to === path) return i.label;
  return 'Übersicht';
}

/** Seiten, auf die Zeitraum und Konto keinen Einfluss haben */
export const PAGES_WITHOUT_FILTERS: string[] = ['/import', '/accounts', '/settings', '/chat', '/review'];
