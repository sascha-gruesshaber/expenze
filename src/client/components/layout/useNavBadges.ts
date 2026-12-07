import { useImportJobs, useSuggestions } from '../../api/hooks';
import type { NavPath } from './nav';

export interface NavBadge { count: number; busy: boolean }

/** Zähler für Dinge, die auf dich warten: Importe mit Rückfrage und offene KI-Vorschläge. */
export function useNavBadges(): Partial<Record<NavPath, NavBadge>> {
  const { data: importJobs } = useImportJobs();
  const { data: suggestions } = useSuggestions();
  return {
    '/import': { count: importJobs?.attention ?? 0, busy: (importJobs?.active ?? 0) > 0 },
    '/review': { count: suggestions?.items.length ?? 0, busy: !!suggestions?.run?.running },
  };
}
