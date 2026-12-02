import { createFileRoute } from '@tanstack/react-router';
import { useImportJobs, useImportActions } from '../api/hooks';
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

  return (
    <>
      <DropZone onFiles={(files) => upload.mutate(Array.from(files))} compact={open.length > 0} />
      {upload.isError && (
        <div className="mt-3 text-[12px] text-exp-red">Upload fehlgeschlagen: {(upload.error as Error).message}</div>
      )}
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
