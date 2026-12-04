import { createFileRoute, Link } from '@tanstack/react-router';
import { Sparkles, Unlock } from 'lucide-react';
import { useImportJobs, useImportActions, usePdfParserAction } from '../api/hooks';
import { ProofDots } from '../components/templates/PdfParsers';
import { useToast } from '../components/layout/Toast';
import { DropZone } from '../components/import/DropZone';
import { ImportQueue } from '../components/import/ImportQueue';
import { ImportLog } from '../components/import/ImportLog';

export const Route = createFileRoute('/import')({
  component: ImportPage,
});

function ImportPage() {
  const { data } = useImportJobs();
  const { upload } = useImportActions();
  const jobs = data?.jobs ?? [];
  const open = jobs.filter(j => j.status !== 'done');
  const history = jobs.filter(j => j.status === 'done');
  const activate = usePdfParserAction();
  const { toast } = useToast();

  return (
    <>
      <DropZone onFiles={(files) => upload.mutate(Array.from(files))} compact={open.length > 0} />
      {upload.isError && (
        <div className="mt-3 text-[12px] text-exp-red">Upload fehlgeschlagen: {(upload.error as Error).message}</div>
      )}
      {(data?.templates_ready ?? []).map(t => (
        <div key={t.parser_id} className="mt-6 border border-accent/30 rounded-2xl bg-accent/5 px-5 py-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Sparkles size={18} className="text-accent shrink-0" />
          <div className="flex-1 min-w-[220px]">
            <div className="text-[13px] font-medium text-text">Neue Vorlage bereit: {t.name}</div>
            <div className="text-[12px] text-text-2 mt-0.5">
              Liest Auszüge dieser Bank genau wie die KI-Modelle. Freigeschaltet werden sie ohne KI gelesen.
            </div>
            <div className="mt-1.5"><ProofDots proofs={t.proofs} required={t.proofs_required} /></div>
          </div>
          <Link to="/settings" search={{ tab: 'templates' }} className="text-[12px] text-accent hover:underline">Details</Link>
          <button
            disabled={activate.isPending}
            onClick={() => activate.mutate({ id: t.parser_id, action: 'activate' }, {
              onSuccess: () => toast(`${t.name} freigeschaltet – Auszüge dieser Bank werden jetzt ohne KI gelesen`),
              onError: (e) => toast((e as Error).message, 'error'),
            })}
            className="text-[12px] font-medium px-4 py-1.5 rounded-lg bg-accent text-white hover:bg-accent/90 inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Unlock size={13} /> Freischalten
          </button>
        </div>
      ))}
      {open.length > 0 && (
        <div className="mt-6">
          <ImportQueue jobs={open} />
        </div>
      )}
      <div className="bg-surface rounded-2xl shadow-card overflow-hidden mt-6">
        <div className="px-6 py-4 border-b border-border">
          <div className="font-heading font-semibold text-[15px]">Import-Verlauf</div>
        </div>
        <div className="p-6">
          <ImportLog imports={history} />
        </div>
      </div>
    </>
  );
}
