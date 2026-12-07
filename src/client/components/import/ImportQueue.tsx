import { useState } from 'react';
import { CheckCircle2, XCircle, Loader2, AlertTriangle, Eye, FileText, ChevronDown, ChevronRight, Brain, Pencil, Check, Zap, RotateCcw, Trash2, Sparkles } from 'lucide-react';
import { useImportJob, useImportActions, useImportAutoApprove, useSetImportAutoApprove, usePdfAiSettings, type ImportJob } from '../../api/hooks';
import { BankLogo } from '../BankLogo';
import { fmtDate, formatBytes, formatEUR } from '../../lib/format';
import { ProofDots } from '../templates/PdfParsers';
import { Button, IconButton } from '../ui/Button';
import { Loading } from '../ui/States';
import { Notice } from '../ui/Notice';
import { TxPreviewTable } from '../ui/TxPreviewTable';

/** Offene Importe: laufen, warten auf Prüfung oder sind fehlgeschlagen. */
export function ImportQueue({ jobs }: { jobs: ImportJob[] }) {
  const { data: auto } = useImportAutoApprove();
  const setAuto = useSetImportAutoApprove();
  // Viele Auszüge, die auf dieselbe Vorlagen-Entscheidung warten, sind eine Frage
  const templateQuestions = new Set(jobs.filter(j => j.status === 'template_choice').map(j => j.template_choice?.parser_id)).size;
  const attention = jobs.filter(j => ['needs_review', 'conflict', 'ai_consent'].includes(j.status)).length + templateQuestions;
  // Die Rückfrage nur beim ersten wartenden Auszug je Vorlage zeigen
  const askOn = new Set<number>();
  const seen = new Set<number | undefined>();
  for (const j of jobs) {
    if (j.status !== 'template_choice' || seen.has(j.template_choice?.parser_id)) continue;
    seen.add(j.template_choice?.parser_id);
    askOn.add(j.id);
  }
  const running = jobs.filter(j => ['queued', 'parsing', 'confirmed', 'importing'].includes(j.status)).length;

  return (
    <div className="bg-surface rounded-2xl shadow-card overflow-hidden">
      <div className="px-4 sm:px-6 py-4 border-b border-border flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="font-heading font-semibold text-[15px]">Offene Importe</div>
          <div className="text-[12px] text-text-3 mt-0.5">
            {running > 0 && <>{running} in Arbeit</>}
            {running > 0 && attention > 0 && ' · '}
            {attention > 0 && <span className="text-exp-blue">{attention} {attention === 1 ? 'wartet' : 'warten'} auf dich</span>}
            {running === 0 && attention === 0 && 'Läuft im Hintergrund weiter, auch wenn du die Seite verlässt.'}
          </div>
        </div>
        <button
          onClick={() => setAuto.mutate(!auto?.enabled)}
          className={`shrink-0 flex items-center gap-1.5 text-[12px] font-medium px-2.5 py-1 rounded-lg whitespace-nowrap transition-colors cursor-pointer ${
            auto?.enabled ? 'bg-accent/10 text-accent' : 'text-text-3 hover:text-text-2 hover:bg-surface-2'
          }`}
          title="Dateien in bekanntem Format ohne KI direkt übernehmen"
        >
          <Zap size={12} />
          <span>Automatisch<span className="max-sm:sr-only"> übernehmen</span>: {auto?.enabled ? 'an' : 'aus'}</span>
        </button>
      </div>
      <div className="divide-y divide-border">
        {jobs.map((job, i) => <JobCard key={job.id} job={job} index={i} ask={askOn.has(job.id)} waiting={jobs.filter(j => j.status === 'template_choice' && j.template_choice?.parser_id === job.template_choice?.parser_id).length} />)}
      </div>
    </div>
  );
}

const STATUS_TEXT: Partial<Record<ImportJob['status'], string>> = {
  queued: 'Wartet…',
  parsing: 'Wird analysiert…',
  confirmed: 'Wird gleich importiert…',
};

function JobCard({ job, index, ask, waiting }: { job: ImportJob; index: number; ask: boolean; waiting: number }) {
  const actions = useImportActions();
  const [open, setOpen] = useState(true);
  const isPdf = job.filename.toLowerCase().endsWith('.pdf');
  const busy = ['queued', 'parsing', 'confirmed', 'importing'].includes(job.status);

  return (
    <div className="px-4 sm:px-6 py-3.5 animate-fade-slide-up" style={{ animationDelay: `${index * 40}ms` }}>
      <div className="flex items-center gap-3">
        <div className="shrink-0 w-5 h-5 flex items-center justify-center">
          {busy && <Loader2 size={18} className="text-accent animate-spin" />}
          {job.status === 'done' && <CheckCircle2 size={18} className="text-good" />}
          {job.status === 'error' && <XCircle size={18} className="text-exp-red" />}
          {job.status === 'conflict' && <AlertTriangle size={18} className="text-exp-amber" />}
          {job.status === 'needs_review' && <Eye size={18} className="text-exp-blue" />}
          {job.status === 'ai_consent' && <Brain size={18} className="text-exp-amber" />}
          {job.status === 'template_choice' && <Sparkles size={18} className="text-accent" />}
        </div>

        <button
          className="flex-1 min-w-0 text-left"
          onClick={() => setOpen(o => !o)}
          disabled={job.status !== 'needs_review'}
        >
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-medium truncate text-text">{job.filename}</span>
            {job.source && <span className="text-[11px] text-text-3 shrink-0 whitespace-nowrap" title="Automatisch hochgeladen">per Skript „{job.source}“</span>}
            {job.bank && <BankLogo bank={job.bank} size={20} />}
          </div>
          <div className="text-[11px] text-text-3 mt-0.5">
            {STATUS_TEXT[job.status] && (isPdf && job.status === 'parsing' ? 'Auszug wird gelesen… Mit KI-Gegenprüfung dauert das 1–2 Minuten.' : STATUS_TEXT[job.status])}
            {job.status === 'importing' && (job.progress
              ? <>Importiere {job.progress.processed}/{job.progress.total}…</>
              : 'Importiere…')}
            {job.status === 'error' && <span className="text-exp-red">{job.error}</span>}
            {job.status === 'conflict' && <span className="text-exp-amber">Mehrere Vorlagen passen. Welche ist richtig?</span>}
            {job.status === 'ai_consent' && <span className="text-exp-amber">Darf die KI diese Datei lesen?</span>}
            {job.status === 'template_choice' && <span className="text-accent">{ask ? 'Vorlage erkannt. Wie soll es weitergehen?' : 'Wartet auf deine Entscheidung zur Vorlage (oben)'}</span>}
            {job.status === 'needs_review' && (
              <span className="text-exp-blue">
                {(job.total ?? 0) - (job.duplicates ?? 0)} neue Buchungen
                {job.duplicates ? ` · ${job.duplicates} schon vorhanden` : ''}
                {job.ai_generated ? ' · per KI erkannt' : ''} · bitte prüfen
              </span>
            )}
          </div>
        </button>

        <div className="shrink-0 flex items-center gap-1 text-[11px] text-text-3">
          <span className="max-sm:hidden">{job.file_size ? formatBytes(job.file_size) : ''}</span>
          {job.status === 'error' && (
            <IconButton onClick={() => actions.retry.mutate(job.id)} title="Erneut versuchen">
              <RotateCcw size={14} />
            </IconButton>
          )}
          {!busy && (
            <IconButton tone="danger" onClick={() => actions.remove.mutate(job.id)} title="Verwerfen">
              <Trash2 size={14} />
            </IconButton>
          )}
        </div>
      </div>

      {job.status === 'importing' && job.progress && job.progress.total > 0 && (
        <div className="ml-8 mt-2 h-1 bg-surface-2 rounded-full overflow-hidden">
          <div className="h-full rounded-full bg-accent transition-all duration-300" style={{ width: `${(job.progress.processed / job.progress.total) * 100}%` }} />
        </div>
      )}

      {job.status === 'conflict' && job.matching_templates && (
        <div className="sm:ml-8 mt-2 flex flex-wrap gap-2">
          {job.matching_templates.map(t => (
            <button
              key={t.id}
              onClick={() => actions.chooseTemplate.mutate({ id: job.id, templateId: t.id })}
              className="text-[12px] font-medium px-3 py-1.5 rounded-lg border border-border-2 bg-surface-2 text-text-2 hover:bg-accent/10 hover:text-accent hover:border-accent/30 transition-colors"
            >
              {t.name}
            </button>
          ))}
        </div>
      )}

      {job.status === 'template_choice' && ask && job.template_choice && <TemplateChoiceCard job={job} waiting={waiting} />}

      {job.status === 'ai_consent' && (
        <div className="sm:ml-8 mt-2 border border-exp-amber/30 rounded-xl bg-exp-amber/5 p-4">
          <div className="flex items-start gap-3 mb-3">
            <Brain size={18} className="text-exp-amber shrink-0 mt-0.5" />
            <div className="text-[12px] text-text-2 leading-relaxed">
              {job.consent_reason?.startsWith('pdf') ? (
                <>Die <span className="font-medium text-text">ganze PDF</span> geht an deinen KI-Anbieter.</>
              ) : (
                <>Für diese CSV gibt es noch keine Vorlage. Die <span className="font-medium text-text">ersten Zeilen</span> gehen an deinen KI-Anbieter.</>
              )}
              <div className="text-text-3 mt-1">Gilt auch für künftige Importe, abschaltbar in den Einstellungen.</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" className="max-sm:flex-1" onClick={() => actions.remove.mutate(job.id)}>Abbrechen</Button>
            <Button size="sm" className="max-sm:flex-1" busy={actions.consent.isPending} onClick={() => actions.consent.mutate(job.id)}>Erlauben</Button>
          </div>
        </div>
      )}

      {job.status === 'needs_review' && open && <PreviewPanel job={job} />}
    </div>
  );
}

function PreviewPanel({ job }: { job: ImportJob }) {
  const { data, isLoading } = useImportJob(job.id);
  const actions = useImportActions();
  const isPdf = job.filename.toLowerCase().endsWith('.pdf');
  const [showPdf, setShowPdf] = useState(true);
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [editingBank, setEditingBank] = useState(false);
  const [bankName, setBankName] = useState(job.bank || '');

  if (isLoading || !data?.preview) {
    return <Loading inline label="Lade Vorschau…" className="ml-8 mt-3 text-[12px]" />;
  }

  const txs = data.preview.transactions;
  const fresh = txs.filter(t => !t.isDuplicate);
  const shown = showDuplicates ? txs : fresh;
  const totalCredit = fresh.filter(t => t.direction === 'credit').reduce((s, t) => s + t.amount, 0);
  const totalDebit = fresh.filter(t => t.direction === 'debit').reduce((s, t) => s + t.amount, 0);
  const dates = txs.map(t => t.bu_date).filter(Boolean).sort() as string[];
  const dateRange = dates.length ? `${fmtDate(dates[0])} – ${fmtDate(dates[dates.length - 1])}` : '–';
  const accountInfo = data.preview.accountInfo;
  const pdfInfo = data.preview.pdfInfo;
  const agreedModels = pdfInfo?.models?.filter(m => m.agreed).map(m => m.model.split('/').pop()) ?? [];

  return (
    <div className="mt-3 border border-border rounded-xl overflow-hidden bg-surface">
      <div className={isPdf && showPdf ? 'grid grid-cols-1 lg:grid-cols-[1fr_2fr]' : ''}>
        {isPdf && showPdf && (
          <div className="border-b lg:border-b-0 lg:border-r border-border bg-surface-2/30">
            <iframe src={`/api/imports/${job.id}/file#toolbar=0&navpanes=0`} className="w-full h-[400px] lg:h-full lg:min-h-[500px]" title="PDF-Vorschau" />
          </div>
        )}
        <div className="flex flex-col min-h-0">
          {isPdf && (
            <button
              onClick={() => setShowPdf(!showPdf)}
              className="flex items-center gap-2.5 w-full px-4 py-2.5 text-[12px] font-medium bg-exp-blue/8 text-exp-blue hover:bg-exp-blue/12 border-b border-border transition-colors cursor-pointer"
            >
              <FileText size={14} />
              <span>{showPdf ? 'PDF-Original ausblenden' : 'PDF-Original anzeigen'}</span>
              {showPdf ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          )}

          <div className="px-4 py-3 bg-surface-2/50 border-b border-border shrink-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-2.5 text-[11px] text-text-3">
              {editingBank ? (
                <span className="inline-flex items-center gap-1.5">
                  <input
                    type="text" value={bankName} onChange={(e) => setBankName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') setEditingBank(false); if (e.key === 'Escape') { setBankName(job.bank || ''); setEditingBank(false); } }}
                    className="text-[12px] font-medium bg-surface border border-border rounded-sm px-2 py-0.5 outline-hidden focus:border-accent text-text w-48"
                    autoFocus
                  />
                  <button onClick={() => setEditingBank(false)} className="p-0.5 text-accent hover:text-accent/80"><Check size={13} /></button>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5">
                  <BankLogo bank={bankName} size={18} />
                  <span className="text-text-2 font-medium">{bankName}</span>
                  <button onClick={() => setEditingBank(true)} className="p-0.5 text-text-3 hover:text-accent transition-colors" title="Bank umbenennen">
                    <Pencil size={11} />
                  </button>
                  {job.ai_generated && <span className="text-[10px] px-1.5 py-0.5 rounded-sm bg-exp-purple/10 text-exp-purple font-medium">KI</span>}
                </span>
              )}
              {accountInfo?.iban && <span>IBAN: {accountInfo.iban}</span>}
              {accountInfo?.accountNumber && !accountInfo?.iban && <span>Konto: {accountInfo.accountNumber}</span>}
            </div>
            {pdfInfo && (
              <div className={`mb-2.5 text-[11px] rounded-lg px-2.5 py-1.5 ${pdfInfo.mode === 'script' ? 'bg-good/10 text-good' : pdfInfo.mode === 'consensus' ? 'bg-exp-blue/8 text-exp-blue' : 'bg-exp-amber/10 text-exp-amber'}`}>
                {pdfInfo.mode === 'script' && <>Mit Vorlage gelesen ({pdfInfo.parser?.name}, v{pdfInfo.parser?.version}), ohne KI.</>}
                {pdfInfo.mode === 'consensus' && <>{agreedModels.length} KI-Modelle haben den Auszug unabhängig gelesen und dasselbe Ergebnis ({agreedModels.join(', ')}).</>}
                {pdfInfo.mode === 'single' && <>Die KI-Modelle sind sich nicht einig. Gezeigt wird das plausibelste Ergebnis, bitte genau prüfen.</>}
                {pdfInfo.saldo_ok ? ' Saldo stimmt.' : pdfInfo.saldo_message ? ` ${pdfInfo.saldo_message}` : ''}
              </div>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]">
              <Stat label="Zeitraum" value={dateRange} />
              <Stat label="Eingänge (neu)" value={formatEUR(totalCredit, { sign: true })} className="text-good" />
              <Stat label="Ausgänge (neu)" value={formatEUR(-totalDebit, { sign: true })} className="text-text" />
              <Stat label="Saldo (neu)" value={formatEUR(totalCredit - totalDebit, { sign: true })} className={totalCredit - totalDebit >= 0 ? 'text-good' : 'text-exp-red'} />
            </div>
            {txs.length !== fresh.length && (
              <label className="mt-2 flex items-center gap-2 text-[11px] text-text-3 cursor-pointer">
                <input type="checkbox" checked={showDuplicates} onChange={e => setShowDuplicates(e.target.checked)} className="accent-accent" />
                {txs.length - fresh.length} schon vorhandene Buchungen anzeigen (werden übersprungen)
              </label>
            )}
          </div>

          {job.saldo_warning && (
            <Notice tone="warn" className="m-3 shrink-0">
              <div className="font-medium">Saldo stimmt nicht, auch nach zweitem Versuch. Bitte prüfen.</div>
              <div className="mt-0.5 text-text-3">{job.saldo_warning}</div>
            </Notice>
          )}

          <TxPreviewTable rows={shown} className="flex-1 min-h-0 max-h-[350px]" />

          <div className="px-4 py-3 border-t border-border flex items-center justify-between gap-2 bg-surface-2/30 shrink-0">
            <Button variant="secondary" onClick={() => actions.remove.mutate(job.id)}>Verwerfen</Button>
            <Button
              busy={actions.confirm.isPending}
              disabled={fresh.length === 0}
              short={fresh.length === 0 ? 'Nichts Neues' : `${fresh.length} importieren`}
              className="max-sm:flex-1"
              onClick={() => actions.confirm.mutate({ id: job.id, bankName: bankName !== job.bank ? bankName : undefined })}
            >
              {fresh.length === 0 ? 'Nichts Neues' : `${fresh.length} Buchungen importieren`}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, className = 'text-text' }: { label: string; value: string; className?: string }) {
  return (
    <div>
      <div className="text-text-3 mb-0.5">{label}</div>
      <div className={`font-medium ${className}`}>{value}</div>
    </div>
  );
}

const AI_MORE = 10;

/** Geprüfte PDF-Vorlage passt: Vorlage benutzen oder weiter per KI lesen. */
function TemplateChoiceCard({ job, waiting }: { job: ImportJob; waiting: number }) {
  const actions = useImportActions();
  const t = job.template_choice!;
  const spotCheckEvery = usePdfAiSettings().data?.spotCheckEvery ?? 0;
  const pending = actions.pdfTemplate.isPending;
  const choose = (choice: 'template' | 'ai_once' | 'ai_today' | 'ai_more') => actions.pdfTemplate.mutate({ id: job.id, choice, count: choice === 'ai_more' ? AI_MORE : undefined });
  return (
    <div className="sm:ml-8 mt-2 border border-accent/30 rounded-xl bg-accent/5 p-4">
      <div className="flex items-start gap-3 mb-3">
        <Sparkles size={18} className="text-accent shrink-0 mt-0.5" />
        <div className="text-[12px] text-text-2 leading-relaxed">
          <div className="text-[13px] font-medium text-text">Vorlage erkannt: {t.name}</div>
          <div className="mt-1">
            Die Vorlage hat {t.proofs} Auszüge genau wie die KI gelesen.
            Mit ihr liest expenze {waiting > 1 ? `die ${waiting} wartenden Auszüge` : 'Auszüge dieser Bank'} ohne KI: schneller, kostenlos, nichts verlässt den Server.
          </div>
          <div className="mt-2"><ProofDots proofs={t.proofs} required={t.proofs_required} /></div>
          <div className="text-text-3 mt-2">
            Unsicher? Lass noch ein paar Auszüge von der KI lesen, das verbessert die Vorlage.
            {spotCheckEvery > 0 && ` Jeden ${spotCheckEvery}. Import mit Vorlage prüft die KI ohnehin gegen.`}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" className="max-sm:w-full" disabled={pending} onClick={() => choose('template')}>Vorlage benutzen</Button>
        {/* Am Handy stehen die drei KI-Wege unter einer Zeile „Oder weiter mit KI“ kurz nebeneinander */}
        <span className="sm:hidden basis-full text-[11px] text-text-3 -mb-0.5" aria-hidden="true">Oder weiter mit KI:</span>
        <Button size="sm" variant="secondary" className="max-sm:flex-1 whitespace-nowrap" short={`Noch ${AI_MORE}`} disabled={pending} onClick={() => choose('ai_more')} title={`Die nächsten ${AI_MORE} Auszüge per KI lesen, danach wieder fragen`}>Noch {AI_MORE} Importe mit KI</Button>
        <Button size="sm" variant="secondary" className="max-sm:flex-1 whitespace-nowrap" short="Heute" disabled={pending} onClick={() => choose('ai_today')} title="Heute nicht mehr fragen, alle Auszüge per KI lesen">Heute weiter mit KI</Button>
        <Button size="sm" variant="secondary" className="max-sm:flex-1 whitespace-nowrap" short="Nur diesen" disabled={pending} onClick={() => choose('ai_once')} title="Nur diesen Auszug per KI lesen, beim nächsten wieder fragen">Nur diesen mit KI</Button>
      </div>
    </div>
  );
}
