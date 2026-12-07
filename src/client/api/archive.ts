import { useQuery } from '@tanstack/react-query';
import { apiFetch } from './client';
import { scopeQs, type ScopeFilters } from './shared';

export type DocumentKind = 'pdf' | 'csv' | 'mt940' | 'camt';

/** Archivierte Originaldatei eines Imports */
export interface ArchiveDocument {
  id: number;
  title: string;
  /** true = Überschrift steht so im Auszug, false = aus Art und Zeitraum gebildet */
  title_from_document: boolean;
  filename: string;
  kind: DocumentKind;
  file_size: number;
  period_from: string | null;
  period_to: string | null;
  tx_count: number;
  import_id: number | null;
  created_at: string;
  account: { id: number; name: string; bank: string } | null;
  /** Dateiname beim Herunterladen */
  download_name: string;
}

interface ArchiveList {
  documents: ArchiveDocument[];
  total_size: number;
  /** Alle Auszüge im Archiv, ohne Filter */
  total: number;
}

export interface ArchiveQuery extends ScopeFilters { q?: string }

const archiveQs = ({ account, ...rest }: ArchiveQuery) => scopeQs(account, rest as Record<string, string | undefined>);

export function useArchive(query: ArchiveQuery) {
  const qs = archiveQs(query);
  return useQuery<ArchiveList>({ queryKey: ['archive', qs], queryFn: () => apiFetch(`/archive${qs}`) });
}

/** Adresse einer archivierten Datei: zum Ansehen im Browser (nur PDF) oder als Download */
export const archiveFileHref = (id: number, download = false) => `/api/archive/${id}/file${download ? '?download=1' : ''}`;

/** Adresse der ZIP-Datei mit allen Auszügen des Filters */
export const archiveZipHref = (query: ArchiveQuery) => `/api/archive/zip${archiveQs(query)}`;
