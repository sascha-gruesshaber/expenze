import { useState, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronRight, Code2, FileText, Lock, RotateCcw, ShieldCheck, Sparkles, Unlock, X } from 'lucide-react';
import {
  usePdfParsers, usePdfParser, usePdfParserAction, useDeletePdfParser, useDeletePdfSample, usePdfAiSettings, useSavePdfAiSettings,
  type PdfParserAction, type PdfParserStatus, type PdfParserSummary, type PdfSampleInfo,
} from '../../api/hooks';
import { fmtDate, formatNum, formatUsd } from '../../lib/format';
import { useToast } from '../layout/Toast';
import { Button, IconButton } from '../ui/Button';
import { Section, SectionLabel } from '../ui/Card';
import { ConfirmButton, ConfirmDeleteButton } from '../ui/Confirm';
import { FieldSelect, inputCls } from '../ui/Field';
import { Modal, ModalBody, ModalHeader } from '../ui/Modal';
import { Notice } from '../ui/Notice';
import { Loading } from '../ui/States';

const STATUS: Record<PdfParserStatus, { label: string; cls: string; hint?: string }> = {
  learning: { label: 'Lernt', cls: 'bg-exp-amber/10 text-exp-amber', hint: 'Sammelt Beweise. Freischalten geht ab einem Beweis.' },
  ready: { label: 'Bereit zur Freischaltung', cls: 'bg-exp-blue/10 text-exp-blue', hint: 'Genug Beweise. Beim nächsten Import fragen wir, ob die Vorlage übernehmen soll.' },
  active: { label: 'Aktiv · liest ohne KI', cls: 'bg-accent/10 text-accent', hint: 'Liest ohne KI, nichts verlässt den Server. Stichproben prüfen weiter.' },
  attention: { label: 'Prüfung nötig', cls: 'bg-exp-red/10 text-exp-red', hint: 'Passt bei einem Auszug nicht mehr (neues Layout?). Diese Auszüge liest wieder die KI.' },
  disabled: { label: 'Aus', cls: 'bg-surface-2 text-text-3' },
};

const shortModel = (m: string) => m.split('/').pop()!.replace(/-\d{4}$/, '');
const auszuege = (n: number) => `${n} ${n === 1 ? 'Auszug' : 'Auszüge'}`;
const canActivate = (p: { status: PdfParserStatus; proofs: number }) => p.status === 'ready' || (p.status === 'learning' && p.proofs >= 1);

function StatusBadge({ status }: { status: PdfParserStatus }) {
  const s = STATUS[status] ?? STATUS.learning;
  return <span title={s.hint} className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${s.cls}`}>{s.label}</span>;
}

export function ProofDots({ proofs, required }: { proofs: number; required: number }) {
  return (
    <span className="inline-flex items-center gap-1" title={`${proofs} von ${required} Beweisen`}>
      {Array.from({ length: Math.max(required, Math.min(proofs, 10)) }, (_, i) => (
        <span key={i} className={`w-2 h-2 rounded-full ${i < proofs ? 'bg-accent' : 'bg-border-2'}`} />
      ))}
      <span className="text-[11px] text-text-3 ml-1 tabular-nums">{proofs}/{required} Beweise</span>
    </span>
  );
}

/** Aktionen auf einer PDF-Vorlage mit Erfolgsmeldung. */
function useParserAction() {
  const action = usePdfParserAction();
  const { toast, toastError } = useToast();
  return (id: number, a: PdfParserAction, msg: string, body?: object) =>
    action.mutate({ id, action: a, body }, { onSuccess: () => toast(msg), onError: (e) => toastError(e) });
}

function ActivateButton({ p, required, onActivate }: { p: { status: PdfParserStatus; proofs: number }; required: number; onActivate: () => void }) {
  if (!canActivate(p)) return null;
  const ready = p.status === 'ready';
  return (
    <Button size="sm" variant={ready ? 'primary' : 'secondary'} icon={<Unlock size={13} />} onClick={onActivate} title={ready ? undefined : `${p.proofs} von ${required} Beweisen`}>
      {ready ? 'Freischalten' : 'Schon jetzt freischalten'}
    </Button>
  );
}

/** Abschnitt im Vorlagen-Tab: alle gelernten PDF-Vorlagen. */
export function PdfParserSection() {
  const { data } = usePdfParsers();
  const run = useParserAction();
  const [openId, setOpenId] = useState<number | null>(null);
  const parsers = data?.parsers ?? [];
  const required = data?.proofs_required ?? 5;
  const disputed = (data?.unassigned ?? []).filter(s => s.status === 'disputed');

  const reverify = (p: PdfParserSummary) => run(p.id, 'reverify', 'Nachprüfung läuft');

  return (
    <div>
      <SectionLabel className="mb-1">PDF-Vorlagen (lernen mit)</SectionLabel>
      <p className="text-[12px] text-text-3 mb-3 max-w-2xl leading-relaxed">
        Für jede Bank schreibt die KI eine Vorlage, die Auszüge ohne KI liest. Lesen mindestens zwei Modelle einen Auszug genau wie die
        Vorlage, zählt das als Beweis. Ab {required} Beweisen fragen wir beim Import, ob du sie nutzen willst.
      </p>

      {parsers.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-5 py-6 text-[13px] text-text-3">
          Noch keine PDF-Vorlagen. Sobald du einen PDF-Auszug importierst, entsteht die erste.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {parsers.map(p => (
            <div key={p.id} className="bg-surface border border-border rounded-xl p-4 shadow-card">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <FileText size={15} className="text-text-3 shrink-0" />
                    <span className="text-[14px] font-semibold text-text truncate">{p.name}</span>
                    <StatusBadge status={p.status} />
                  </div>
                  <div className="mt-2"><ProofDots proofs={p.proofs} required={required} /></div>
                  <div className="text-[11px] text-text-3 mt-1.5">
                    v{p.version}{p.model ? ` · von ${shortModel(p.model)}` : ''} · {auszuege(p.samples)}
                    {p.runs > 0 && ` · ${formatNum(p.runs)}× ohne KI`} · Kosten {formatUsd(p.cost_usd)}
                  </div>
                </div>
                <button onClick={() => setOpenId(p.id)} className="shrink-0 text-[12px] text-accent hover:underline">Details</button>
              </div>

              {p.busy && <Loading inline label={p.progress || 'Arbeitet…'} className="mt-3 text-[12px]" />}
              {!p.busy && p.last_error && <Notice tone="error" className="mt-3">{p.last_error}</Notice>}

              <div className="mt-3 flex flex-wrap gap-2">
                <ActivateButton p={p} required={required} onActivate={() => run(p.id, 'activate', `${p.name} freigeschaltet: liest jetzt ohne KI`)} />
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Sparkles size={13} />}
                  disabled={p.busy}
                  onClick={() => reverify(p)}
                  title="Auszüge neu lesen lassen und die Vorlage bei Abweichungen korrigieren"
                >
                  Mit KI nachprüfen
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {disputed.length > 0 && (
        <Notice tone="warn" className="mt-4">
          <div className="font-medium text-text mb-1">Auszüge ohne Einigung der Modelle</div>
          Diese Auszüge haben die Modelle unterschiedlich gelesen. Sie zählen nicht als Beweis:
          <ul className="mt-1 list-disc pl-5">
            {disputed.map(s => (
              <li key={s.id}>
                {s.filename} ({fmtDate(s.created_at, true)}): {s.verifications.map(v => `${shortModel(v.model)} ${v.ok ? `${v.tx_count} Buchungen${v.saldo_ok ? '' : ', Saldo falsch'}` : 'Fehler'}`).join(' · ')}
              </li>
            ))}
          </ul>
        </Notice>
      )}

      {openId !== null && <PdfParserDialog id={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function SampleCheck({ s }: { s: PdfSampleInfo }) {
  const check = s.check;
  if (!check) return null;
  // Mit Referenz: exakter Vergleich Vorlage ↔ Einigung der Modelle; ohne Referenz bleibt nur die Saldo-Probe
  if (s.status === 'agreed') {
    return check.equal && check.saldo_ok
      ? <span className="text-[11px] font-semibold text-accent inline-flex items-center gap-1"><ShieldCheck size={13} /> Beweis{check.current ? '' : ' (alte Version)'}</span>
      : <span className="text-[11px] font-semibold text-exp-red inline-flex items-center gap-1"><X size={13} /> weicht ab</span>;
  }
  return check.saldo_ok
    ? <span className="text-[11px] text-text-2 inline-flex items-center gap-1" title="Ohne Gegenprüfung durch die KI, zählt nicht als Beweis"><Check size={13} /> Saldo stimmt</span>
    : <span className="text-[11px] font-semibold text-exp-red inline-flex items-center gap-1"><X size={13} /> Saldo stimmt nicht</span>;
}

function SampleRow({ s, onDelete }: { s: PdfSampleInfo; onDelete: () => Promise<unknown> }) {
  const statusText = s.status === 'agreed'
    ? 'Modelle einig'
    : s.status === 'disputed' ? 'Modelle uneinig' : s.status === 'none' ? 'nur von der Vorlage gelesen' : 'wartet';
  return (
    <div className="py-3 border-b border-border/60 last:border-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[13px] text-text font-medium truncate">{s.filename}</div>
          <div className="text-[11px] text-text-3">
            {fmtDate(s.created_at, true)} · {statusText}{s.reference_count !== null ? ` · ${s.reference_count} Buchungen` : ''}{s.cost_usd > 0 ? ` · ${formatUsd(s.cost_usd)}` : ''}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <SampleCheck s={s} />
          <ConfirmDeleteButton
            title="Auszug entfernen"
            confirmLabel="Entfernen"
            size={13}
            message="Auszug entfernen? Er zählt dann nicht mehr als Beweis."
            onConfirm={onDelete}
          />
        </div>
      </div>
      {s.verifications.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mt-1.5">
          {s.verifications.map(v => (
            <span
              key={v.model}
              title={v.error || `${v.tx_count} Buchungen, Saldo-Probe ${v.saldo_ok ? 'stimmt' : 'stimmt nicht'}`}
              className={`px-1.5 py-0.5 rounded-sm text-[10px] font-medium ${v.agreed ? 'bg-accent/10 text-accent' : v.ok ? 'bg-exp-amber/10 text-exp-amber' : 'bg-exp-red/10 text-exp-red'}`}
            >
              {v.agreed ? '✓' : v.ok ? '≠' : '!'} {shortModel(v.model)}
            </span>
          ))}
        </div>
      )}
      {s.check && !s.check.equal && s.check.summary && (
        <pre className="mt-1.5 text-[11px] text-text-2 whitespace-pre-wrap bg-surface-2 rounded-lg px-2.5 py-1.5 max-h-32 overflow-auto">{s.check.summary}</pre>
      )}
    </div>
  );
}

function Toggle({ open, onClick, children }: { open: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button onClick={onClick} aria-expanded={open} className="flex items-center gap-1.5 text-[12px] font-semibold text-text-2">
      {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {children}
    </button>
  );
}

function PdfParserDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const { data: p } = usePdfParser(id);
  const run = useParserAction();
  const del = useDeletePdfParser();
  const delSample = useDeletePdfSample();
  const { toast, toastError } = useToast();
  const [showScript, setShowScript] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const act = (a: PdfParserAction, msg: string, body?: object) => run(id, a, msg, body);
  const fail = (err: unknown) => { toastError(err); throw err; };

  return (
    <Modal onClose={onClose} size="xl" label={p?.name ?? 'PDF-Vorlage'}>
      {!p ? (
        <Loading className="py-16" />
      ) : (
        <>
          <ModalHeader
            onClose={onClose}
            title={<span className="flex items-center gap-2 flex-wrap">{p.name} <StatusBadge status={p.status} /></span>}
          >
            <div className="mt-1.5"><ProofDots proofs={p.proofs} required={p.proofs_required} /></div>
          </ModalHeader>

          <ModalBody className="space-y-5">
            {STATUS[p.status]?.hint && <p className="text-[12px] text-text-2">{STATUS[p.status].hint}</p>}
            {p.busy && <Loading inline label={p.progress || 'Arbeitet…'} className="text-[13px]" />}
            {!p.busy && p.last_error && <Notice tone="error">{p.last_error}</Notice>}

            <div className="flex flex-wrap gap-2">
              <ActivateButton p={p} required={p.proofs_required} onActivate={() => act('activate', 'Freigeschaltet')} />
              {(p.status === 'active' || p.status === 'attention') && (
                <Button size="sm" variant="secondary" icon={<Lock size={13} />} onClick={() => act('deactivate', 'Zurück in der Lernphase')}>Zurück in die Lernphase</Button>
              )}
              <Button size="sm" variant="secondary" icon={<Sparkles size={13} />} disabled={p.busy} onClick={() => act('reverify', 'Nachprüfung läuft')}
                title="Auszüge neu lesen lassen und die Vorlage bei Abweichungen korrigieren">
                Mit KI nachprüfen
              </Button>
              <Button size="sm" variant="secondary" disabled={p.busy} onClick={() => act('reverify', 'Alle Auszüge werden neu geprüft', { all: true })}>Alle Auszüge nachprüfen</Button>
              <Button size="sm" variant="secondary" disabled={p.busy} onClick={() => act('rewrite', 'Skript wird neu geschrieben')}>Neu schreiben lassen</Button>
            </div>

            <section>
              <SectionLabel className="mb-1">Auszüge ({p.samples.length})</SectionLabel>
              {p.samples.length === 0 ? <div className="text-[12px] text-text-3">Keine.</div> : p.samples.map(s => (
                <SampleRow key={s.id} s={s} onDelete={() => delSample.mutateAsync(s.id).then(() => toast('Auszug entfernt'), fail)} />
              ))}
            </section>

            <section>
              <Toggle open={showScript} onClick={() => setShowScript(v => !v)}>
                <Code2 size={14} /> Skript v{p.version}{p.model ? ` (${p.model})` : ''}
              </Toggle>
              {showScript && <pre className="mt-2 text-[11px] leading-relaxed bg-surface-2 rounded-xl p-3 overflow-auto max-h-[50vh]"><code>{p.script}</code></pre>}
              <div className="text-[11px] text-text-3 mt-1">
                Erkennung über: {p.keywords.length ? p.keywords.map(k => `„${k}“`).join(', ') : '–'} · läuft in einer Sandbox ohne Datei- und Netzzugriff
              </div>
              <div className="text-[11px] text-text-3 mt-1">
                Layout-Merkmale: {p.anchors.length ? p.anchors.map((a, i) => (
                  <span key={i}>{i > 0 && ' · '}<span title={`/${a.pattern}/${a.x_min != null || a.x_max != null ? ` bei x ${a.x_min ?? '…'}–${a.x_max ?? '…'} pt` : ''}`} className="underline decoration-dotted cursor-help">{a.description}</span></span>
                )) : 'keine'}
                <span className="block">Fehlt eines davon oder stimmt der Saldo nicht, liest die KI den Auszug.</span>
              </div>
            </section>

            {p.history.length > 0 && (
              <section>
                <Toggle open={showHistory} onClick={() => setShowHistory(v => !v)}>Frühere Versionen ({p.history.length})</Toggle>
                {showHistory && (
                  <div className="mt-2 space-y-1">
                    {[...p.history].reverse().map(h => (
                      <div key={`${h.version}-${h.created_at}`} className="flex items-center justify-between gap-3 text-[12px] text-text-2">
                        <span>v{h.version} · {h.model ? shortModel(h.model) : '–'} · {fmtDate(h.created_at, true)} · {h.reason}</span>
                        <button onClick={() => act('rollback', `v${h.version} wiederhergestellt, wird geprüft`, { version: h.version })} className="text-accent inline-flex items-center gap-1 hover:underline shrink-0">
                          <RotateCcw size={12} /> Wiederherstellen
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            <div className="pt-2 border-t border-border flex flex-wrap justify-between items-center gap-2 text-[11px] text-text-3">
              <span>Kosten bisher {formatUsd(p.cost_usd)} · erstellt {fmtDate(p.created_at, true)}{p.activated_at ? ` · freigeschaltet ${fmtDate(p.activated_at, true)}` : ''}</span>
              <ConfirmButton
                message={`Vorlage „${p.name}“ löschen? Die Auszüge bleiben erhalten.`}
                onConfirm={() => del.mutateAsync(id).then(() => { toast('Vorlage gelöscht'); onClose(); }, fail)}
                className="text-exp-red hover:underline cursor-pointer"
              >
                Vorlage löschen
              </ConfirmButton>
            </div>
          </ModalBody>
        </>
      )}
    </Modal>
  );
}

/** Einstellungen im KI-Tab: Modelle für Gegenprüfung und Vorlagen, Beweis-Schwelle, Stichproben. */
export function PdfAiSettingsSection() {
  const { data } = usePdfAiSettings();
  const save = useSavePdfAiSettings();
  const { toast, toastError } = useToast();
  if (!data) return null;
  const models = data.zdr_models;
  const label = (id: string) => {
    const m = models.find(x => x.id === id);
    if (!m) return id;
    return m.prompt != null && m.completion != null ? `${m.name} · ${formatNum(m.prompt, 2)} / ${formatNum(m.completion, 2)} $ je Mio. Token` : m.name;
  };
  const options = (current: string) => {
    const ids = models.map(m => m.id);
    return [...(ids.includes(current) ? [] : [current]), ...ids].map(id => ({ value: id, label: label(id) }));
  };
  const persist = (patch: Parameters<typeof save.mutate>[0]) =>
    save.mutate(patch, { onSuccess: () => toast('Gespeichert'), onError: (e) => toastError(e) });
  const minVerify = data.zdr ? 2 : 1;
  const numberCls = `${inputCls} mt-1`;

  return (
    <Section title="PDF-Import mit Gegenprüfung">
      <p className="text-[12px] text-text-3 mb-4 leading-relaxed">
        {data.zdr ? 'Die Liste zeigt nur Modelle mit Zero Data Retention.' : 'Ein Modell genügt zum Lesen. Vorlagen lernt expenze erst ab zwei Modellen.'}
      </p>
      <div className="space-y-4">
        <div>
          <div className="text-[12px] text-text font-medium mb-1">Modelle für die Gegenprüfung ({minVerify}–4, möglichst aus verschiedenen Familien)</div>
          <div className="space-y-1.5">
            {data.verifyModels.map((m, i) => (
              <div key={i} className="flex gap-2">
                <FieldSelect value={m} onChange={(v) => persist({ verifyModels: data.verifyModels.map((x, j) => (j === i ? v : x)) })} options={options(m)} />
                {data.verifyModels.length > minVerify && (
                  <IconButton tone="danger" title="Modell entfernen" onClick={() => persist({ verifyModels: data.verifyModels.filter((_, j) => j !== i) })}><X size={14} /></IconButton>
                )}
              </div>
            ))}
            {data.verifyModels.length < 4 && models.some(m => !data.verifyModels.includes(m.id)) && (
              <button onClick={() => persist({ verifyModels: [...data.verifyModels, models.find(m => !data.verifyModels.includes(m.id))!.id] })} className="text-[12px] text-accent hover:underline">+ Modell hinzufügen</button>
            )}
          </div>
        </div>
        <div>
          <div className="text-[12px] text-text font-medium mb-1">Modell, das die Vorlagen schreibt und repariert</div>
          <FieldSelect value={data.scriptModel} onChange={(v) => persist({ scriptModel: v })} options={options(data.scriptModel)} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block">
            <span className="text-[12px] text-text font-medium">Beweise, ab denen wir beim Import nachfragen</span>
            <input type="number" min={1} max={10} defaultValue={data.proofsRequired} onBlur={(e) => Number(e.target.value) !== data.proofsRequired && persist({ proofsRequired: Number(e.target.value) })} className={numberCls} />
          </label>
          <label className="block">
            <span className="text-[12px] text-text font-medium">Stichprobe: jeden n-ten Import mit Vorlage nachprüfen</span>
            <input type="number" min={0} max={100} defaultValue={data.spotCheckEvery} onBlur={(e) => Number(e.target.value) !== data.spotCheckEvery && persist({ spotCheckEvery: Number(e.target.value) })} className={numberCls} />
            <span className="text-[11px] text-text-3">0 = nie</span>
          </label>
        </div>
      </div>
    </Section>
  );
}
