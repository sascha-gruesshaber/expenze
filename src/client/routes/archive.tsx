import { createFileRoute, Link } from '@tanstack/react-router';
import { Archive, Download, Eye, FileArchive, Search } from 'lucide-react';
import { useArchive, archiveFileHref, archiveZipHref, type ArchiveDocument, type DocumentKind } from '../api/hooks';
import { useFilters } from '../lib/filterContext';
import { useUrlState } from '../lib/urlState';
import { fmtDate, formatBytes } from '../lib/format';
import { BankLogo } from '../components/BankLogo';
import { DebouncedInput } from '../components/transactions/FilterBar';
import { Card } from '../components/ui/Card';
import { EmptyState, Loading } from '../components/ui/States';
import { Notice } from '../components/ui/Notice';

export const Route = createFileRoute('/archive')({
  validateSearch: (raw: Record<string, unknown>): { q?: string } => (raw.q != null && raw.q !== '' ? { q: String(raw.q) } : {}),
  component: ArchivePage,
});

const KIND_LABELS: Record<DocumentKind, string> = { pdf: 'PDF', csv: 'CSV', mt940: 'MT940', camt: 'CAMT' };

const linkCls = 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium text-text-2 hover:text-accent hover:bg-accent/8 transition-colors';

function period(doc: ArchiveDocument): string {
  if (!doc.period_from || !doc.period_to) return '–';
  return doc.period_from === doc.period_to ? fmtDate(doc.period_to) : `${fmtDate(doc.period_from)} – ${fmtDate(doc.period_to)}`;
}

function ArchivePage() {
  const { filters } = useFilters();
  const [{ q }, setSearch] = useUrlState({ q: '' });
  const query = { ...filters, q };
  const { data, isLoading, error } = useArchive(query);
  const documents = data?.documents ?? [];

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative w-full md:w-auto md:flex-1 md:max-w-[340px]">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-3" />
          <DebouncedInput
            type="search"
            value={q}
            onCommit={(v) => setSearch({ q: v })}
            placeholder="Titel, Dateiname, Konto…"
            aria-label="Archiv durchsuchen"
            className="bg-surface border border-border text-text font-body text-[13px] pl-9 pr-3 py-2 rounded-xl outline-hidden focus:border-accent focus:ring-1 focus:ring-accent/20 shadow-soft transition-colors w-full"
          />
        </div>
        {documents.length > 0 && (
          <a
            href={archiveZipHref(query)}
            className="ml-auto flex items-center gap-1.5 px-3 py-2 rounded-xl text-[13px] border border-border text-text-2 bg-surface hover:bg-surface-2"
            title="Alle angezeigten Auszüge als ZIP herunterladen, ein Ordner je Konto"
          >
            <FileArchive size={14} /> {documents.length === 1 ? '1 Auszug' : `Alle ${documents.length} Auszüge`} als ZIP
          </a>
        )}
      </div>

      {error && <Notice tone="error" className="mb-4">Das Archiv ließ sich nicht laden: {error.message}</Notice>}

      <Card
        title="Kontoauszüge"
        right={data && documents.length > 0 ? `${documents.length === 1 ? '1 Auszug' : `${documents.length} Auszüge`} · ${formatBytes(data.total_size)}` : undefined}
      >
        {isLoading ? (
          <Loading label="Lade Archiv…" />
        ) : !data ? (
          // Laden fehlgeschlagen (Meldung steht oben): nicht so tun, als wäre das Archiv leer
          null
        ) : documents.length === 0 ? (
          data && data.total > 0 ? (
            <EmptyState
              icon={<Archive size={28} strokeWidth={1.5} />}
              title="Kein Auszug zu diesem Filter"
              text="Ändere oben Zeitraum oder Konto oder die Suche. Ohne Kontoauswahl stehen hier nur die Auszüge der Girokonten."
            />
          ) : (
            <EmptyState
              icon={<Archive size={28} strokeWidth={1.5} />}
              title="Noch nichts im Archiv"
              text="Nach jedem abgeschlossenen Import liegt die Originaldatei hier, mit Konto und Zeitraum. Importe von früher sind nicht dabei."
              action={<Link to="/import" className="text-[13px] text-accent hover:underline">Zum Import</Link>}
            />
          )
        ) : (
          <div className="flex flex-col gap-2">
            {documents.map(doc => <DocumentRow key={doc.id} doc={doc} />)}
          </div>
        )}
      </Card>
    </>
  );
}

function DocumentRow({ doc }: { doc: ArchiveDocument }) {
  return (
    <div className="bg-surface-2 rounded-xl px-4 py-3 flex flex-wrap md:flex-nowrap items-center gap-x-4 gap-y-2">
      <div className="flex items-center gap-3 min-w-0 basis-full md:basis-0 md:flex-1">
        {doc.account ? <BankLogo bank={doc.account.bank} size={28} /> : <div className="w-7 h-7 rounded-xl bg-border shrink-0" />}
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[13px] font-medium text-text truncate" title={doc.title}>{doc.title}</span>
            <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-surface text-[10px] font-semibold text-text-3">{KIND_LABELS[doc.kind] ?? doc.kind}</span>
          </div>
          <div className="text-[11px] text-text-3 truncate" title={doc.filename}>
            {doc.account ? doc.account.name : 'Konto gelöscht'} · {doc.filename}
          </div>
        </div>
      </div>
      <div className="text-[12px] text-text-2 whitespace-nowrap md:w-[170px] shrink-0">{period(doc)}</div>
      <div className="text-[12px] text-text-3 whitespace-nowrap md:w-[150px] shrink-0 md:text-right">
        {doc.import_id ? (
          <Link to="/transactions" search={{ import_id: String(doc.import_id), account: 'all' }} className="hover:text-accent hover:underline" title="Die Buchungen aus diesem Auszug anzeigen">
            {doc.tx_count === 1 ? '1 Buchung' : `${doc.tx_count} Buchungen`}
          </Link>
        ) : (doc.tx_count === 1 ? '1 Buchung' : `${doc.tx_count} Buchungen`)}
        {' · '}{formatBytes(doc.file_size)}
      </div>
      <div className="flex items-center gap-1 shrink-0 ml-auto md:ml-0">
        {doc.kind === 'pdf' && (
          <a href={archiveFileHref(doc.id)} target="_blank" rel="noreferrer" className={linkCls} title="Im Browser ansehen">
            <Eye size={14} /> Ansehen
          </a>
        )}
        <a href={archiveFileHref(doc.id, true)} download={doc.download_name} className={linkCls} title={`Herunterladen als „${doc.download_name}“`}>
          <Download size={14} /> Herunterladen
        </a>
      </div>
    </div>
  );
}
