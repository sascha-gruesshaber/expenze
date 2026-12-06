import { useEffect, useState } from 'react';
import {
  Loader2, ShieldCheck, Sparkles, X, Check, AlertTriangle, FileText, Trash2, RotateCcw, Code2, ChevronDown, ChevronRight, Unlock, Lock,
} from 'lucide-react';
import {
  usePdfParsers, usePdfParser, usePdfParserAction, useDeletePdfParser, useDeletePdfSample, usePdfAiSettings, useSavePdfAiSettings,
  type PdfParserStatus, type PdfParserSummary, type PdfSampleInfo,
} from '../../api/hooks';
import { useToast } from '../layout/Toast';

const STATUS: Record<PdfParserStatus, { label: string; cls: string; hint: string }> = {
  learning: { label: 'Lernt', cls: 'bg-exp-amber/10 text-exp-amber', hint: 'Sammelt Beweise: Jeder neue Auszug wird von mehreren KI-Modellen gelesen und mit dem Skript verglichen. Ab einem Beweis kannst du es schon freischalten.' },
  ready: { label: 'Bereit zur Freischaltung', cls: 'bg-exp-blue/10 text-exp-blue', hint: 'Genug Beweise gesammelt. Beim nächsten Import eines Auszugs dieser Bank fragen wir, ob ab jetzt die Vorlage liest. Nach der Freischaltung liest das Skript Auszüge dieser Bank allein – ohne KI.' },
  active: { label: 'Aktiv · liest ohne KI', cls: 'bg-accent/10 text-accent', hint: 'Auszüge dieser Bank werden nur per Skript gelesen; nichts verlässt den Server. Stichproben prüfen weiter gegen.' },
  attention: { label: 'Prüfung nötig', cls: 'bg-exp-red/10 text-exp-red', hint: 'Das Skript passt bei mindestens einem Auszug nicht mehr (z. B. geändertes Layout). Betroffene Auszüge gehen wieder an die KI.' },
  disabled: { label: 'Aus', cls: 'bg-surface-2 text-text-3', hint: 'Wird nicht verwendet.' },
};

const usd = (v: number) => (v < 1 ? `${(v * 100).toFixed(v < 0.1 ? 2 : 1).replace('.', ',')} ct` : `${v.toFixed(2).replace('.', ',')} $`);
const shortModel = (m: string) => m.split('/').pop()!.replace(/-\d{4}$/, '');
const dt = (s: string) => new Date(s).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });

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

/** Abschnitt im Templates-Tab: alle gelernten PDF-Skripte. */
export function PdfParserSection() {
  const { data } = usePdfParsers();
  const action = usePdfParserAction();
  const { toast } = useToast();
  const [openId, setOpenId] = useState<number | null>(null);
  const parsers = data?.parsers ?? [];
  const required = data?.proofs_required ?? 5;
  const disputed = (data?.unassigned ?? []).filter(s => s.status === 'disputed');

  const run = (p: PdfParserSummary, a: 'activate' | 'reverify', msg: string) =>
    action.mutate({ id: p.id, action: a }, { onSuccess: () => toast(msg), onError: (e) => toast((e as Error).message, 'error') });

  return (
    <div>
      <div className="text-[12px] font-semibold text-text-3 uppercase tracking-wide mb-1">PDF-Skripte (lernend)</div>
      <p className="text-[12px] text-text-3 mb-3 max-w-2xl leading-relaxed">
        Für jedes Bank-Layout schreibt die KI ein Skript, das Auszüge ohne KI liest. Jeder hochgeladene Auszug wird zusätzlich von
        mehreren Modellen unabhängig gelesen; stimmen mindestens zwei überein und liefert das Skript exakt dasselbe, zählt das als Beweis.
        Ab {required} Beweisen fragen wir beim nächsten Import, ob ab jetzt die Vorlage liest; freischalten kannst du schon ab einem Beweis.
      </p>

      {parsers.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-5 py-6 text-[13px] text-text-3">
          Noch keine PDF-Skripte. Lade einen PDF-Kontoauszug hoch – danach entsteht das erste Skript im Hintergrund.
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
                    v{p.version}{p.model ? ` · von ${shortModel(p.model)}` : ''} · {p.samples} {p.samples === 1 ? 'Auszug' : 'Auszüge'}
                    {p.runs > 0 && ` · ${p.runs}× nur per Skript`} · Kosten {usd(p.cost_usd)}
                  </div>
                </div>
                <button onClick={() => setOpenId(p.id)} className="shrink-0 text-[12px] text-accent hover:underline">Details</button>
              </div>

              {p.busy && (
                <div className="mt-3 flex items-center gap-2 text-[12px] text-text-2">
                  <Loader2 size={13} className="animate-spin text-accent" /> {p.progress || 'Arbeitet…'}
                </div>
              )}
              {!p.busy && p.last_error && <div className="mt-3 text-[12px] text-exp-red flex gap-1.5"><AlertTriangle size={13} className="shrink-0 mt-0.5" />{p.last_error}</div>}

              <div className="mt-3 flex flex-wrap gap-2">
                {(p.status === 'ready' || (p.status === 'learning' && p.proofs >= 1)) && (
                  <button
                    onClick={() => run(p, 'activate', `${p.name} freigeschaltet – Auszüge dieser Bank werden jetzt ohne KI gelesen`)}
                    className={p.status === 'ready'
                      ? 'px-3 py-1.5 rounded-lg bg-accent text-white text-[12px] font-medium inline-flex items-center gap-1.5'
                      : 'px-3 py-1.5 rounded-lg border border-accent/40 text-accent text-[12px] font-medium inline-flex items-center gap-1.5 hover:bg-accent/5'}
                    title={p.status === 'ready' ? undefined : `Erst ${p.proofs} von ${required} Beweisen – du kannst trotzdem schon freischalten`}
                  >
                    <Unlock size={13} /> {p.status === 'ready' ? 'Freischalten' : 'Schon jetzt freischalten'}
                  </button>
                )}
                <button
                  disabled={p.busy}
                  onClick={() => run(p, 'reverify', 'Nachprüfung gestartet – die Modelle lesen die Auszüge erneut, das Skript wird bei Abweichungen korrigiert')}
                  className="px-3 py-1.5 rounded-lg border border-border text-[12px] text-text-2 hover:bg-surface-2 inline-flex items-center gap-1.5 disabled:opacity-50"
                  title="Auszüge erneut von mehreren KI-Modellen lesen lassen, mit dem Skript vergleichen und das Skript bei Abweichungen korrigieren"
                >
                  <Sparkles size={13} /> Mit KI nachprüfen &amp; korrigieren
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {disputed.length > 0 && (
        <div className="mt-4 rounded-xl border border-exp-amber/30 bg-exp-amber/5 px-4 py-3 text-[12px] text-text-2">
          <div className="font-medium text-text mb-1">Auszüge ohne Einigung der Modelle</div>
          Diese Auszüge haben die Modelle unterschiedlich gelesen; sie zählen nicht als Beweis und werden für kein Skript verwendet:
          <ul className="mt-1 list-disc pl-5">
            {disputed.map(s => <li key={s.id}>{s.filename} ({dt(s.created_at)}): {s.verifications.map(v => `${shortModel(v.model)} ${v.ok ? `${v.tx_count} Buchungen${v.saldo_ok ? '' : ', Saldo falsch'}` : 'Fehler'}`).join(' · ')}</li>)}
          </ul>
        </div>
      )}

      {openId !== null && <PdfParserDialog id={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function SampleRow({ s, onDelete }: { s: PdfSampleInfo; onDelete: () => void }) {
  const statusText = s.status === 'agreed'
    ? 'Modelle einig'
    : s.status === 'disputed' ? 'Modelle uneinig' : s.status === 'none' ? 'nur per Skript gelesen' : 'wartet';
  const check = s.check;
  return (
    <div className="py-3 border-b border-border/60 last:border-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[13px] text-text font-medium truncate">{s.filename}</div>
          <div className="text-[11px] text-text-3">{dt(s.created_at)} · {statusText}{s.reference_count !== null ? ` · ${s.reference_count} Buchungen` : ''}{s.cost_usd > 0 ? ` · ${usd(s.cost_usd)}` : ''}</div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {check && (s.status === 'agreed'
            // Mit Referenz: exakter Vergleich Skript ↔ Konsens der Modelle
            ? (check.equal && check.saldo_ok
              ? <span className="text-[11px] font-semibold text-accent inline-flex items-center gap-1"><ShieldCheck size={13} /> Beweis{check.current ? '' : ' (alte Version)'}</span>
              : <span className="text-[11px] font-semibold text-exp-red inline-flex items-center gap-1"><X size={13} /> weicht ab</span>)
            // Ohne Referenz (nur per Skript gelesen): nur die Saldo-Probe ist möglich
            : (check.saldo_ok
              ? <span className="text-[11px] text-text-2 inline-flex items-center gap-1" title="Ohne Gegenprüfung durch die KI – zählt nicht als Beweis"><Check size={13} /> Saldo stimmt</span>
              : <span className="text-[11px] font-semibold text-exp-red inline-flex items-center gap-1"><X size={13} /> Saldo stimmt nicht</span>)
          )}
          <button onClick={onDelete} title="Auszug als Beweismaterial entfernen" className="p-1 text-text-3 hover:text-exp-red"><Trash2 size={13} /></button>
        </div>
      </div>
      {s.verifications.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mt-1.5">
          {s.verifications.map(v => (
            <span
              key={v.model}
              title={v.error || `${v.tx_count} Buchungen, Saldo-Probe ${v.saldo_ok ? 'stimmt' : 'stimmt nicht'}`}
              className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${v.agreed ? 'bg-accent/10 text-accent' : v.ok ? 'bg-exp-amber/10 text-exp-amber' : 'bg-exp-red/10 text-exp-red'}`}
            >
              {v.agreed ? '✓' : v.ok ? '≠' : '!'} {shortModel(v.model)}
            </span>
          ))}
        </div>
      )}
      {check && !check.equal && check.summary && (
        <pre className="mt-1.5 text-[11px] text-text-2 whitespace-pre-wrap bg-surface-2 rounded-lg px-2.5 py-1.5 max-h-32 overflow-auto">{check.summary}</pre>
      )}
    </div>
  );
}

function PdfParserDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const { data: p } = usePdfParser(id);
  const action = usePdfParserAction();
  const del = useDeletePdfParser();
  const delSample = useDeletePdfSample();
  const { toast } = useToast();
  const [showScript, setShowScript] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const act = (a: Parameters<typeof action.mutate>[0]['action'], msg: string, body?: object) =>
    action.mutate({ id, action: a, body }, { onSuccess: () => toast(msg), onError: (e) => toast((e as Error).message, 'error') });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="bg-surface rounded-2xl shadow-card-hover border border-border w-full max-w-3xl max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="PDF-Skript">
        {!p ? (
          <div className="p-10 flex justify-center"><Loader2 className="animate-spin text-text-3" /></div>
        ) : (
          <>
            <div className="px-6 py-4 border-b border-border flex items-start justify-between gap-3 sticky top-0 bg-surface z-10">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-heading font-semibold text-[16px] text-text">{p.name}</h3>
                  <StatusBadge status={p.status} />
                </div>
                <div className="mt-1.5"><ProofDots proofs={p.proofs} required={p.proofs_required} /></div>
              </div>
              <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-surface-2 text-text-3" aria-label="Schließen"><X size={18} /></button>
            </div>

            <div className="px-6 py-4 space-y-5">
              <p className="text-[12px] text-text-2">{STATUS[p.status]?.hint}</p>
              {p.busy && <div className="flex items-center gap-2 text-[13px] text-text-2"><Loader2 size={14} className="animate-spin text-accent" /> {p.progress}</div>}
              {!p.busy && p.last_error && <div className="text-[12px] text-exp-red">{p.last_error}</div>}

              <div className="flex flex-wrap gap-2">
                {(p.status === 'ready' || (p.status === 'learning' && p.proofs >= 1)) && (
                  <button onClick={() => act('activate', 'Freigeschaltet')} className="px-3 py-1.5 rounded-lg bg-accent text-white text-[12px] font-medium inline-flex items-center gap-1.5"><Unlock size={13} /> {p.status === 'ready' ? 'Freischalten' : 'Schon jetzt freischalten'}</button>
                )}
                {(p.status === 'active' || p.status === 'attention') && (
                  <button onClick={() => act('deactivate', 'Zurück in der Lernphase – Auszüge gehen wieder an die KI')} className="px-3 py-1.5 rounded-lg border border-border text-[12px] text-text-2 hover:bg-surface-2 inline-flex items-center gap-1.5"><Lock size={13} /> Zurück in die Lernphase</button>
                )}
                <button disabled={p.busy} onClick={() => act('reverify', 'Nachprüfung gestartet')} className="px-3 py-1.5 rounded-lg border border-border text-[12px] text-text-2 hover:bg-surface-2 inline-flex items-center gap-1.5 disabled:opacity-50"><Sparkles size={13} /> Mit KI nachprüfen &amp; korrigieren</button>
                <button disabled={p.busy} onClick={() => act('reverify', 'Alle Auszüge werden erneut geprüft', { all: true })} className="px-3 py-1.5 rounded-lg border border-border text-[12px] text-text-2 hover:bg-surface-2 disabled:opacity-50">Alle Auszüge nachprüfen</button>
                <button disabled={p.busy} onClick={() => act('rewrite', 'Skript wird neu geschrieben')} className="px-3 py-1.5 rounded-lg border border-border text-[12px] text-text-2 hover:bg-surface-2 disabled:opacity-50">Neu schreiben lassen</button>
              </div>

              <section>
                <div className="text-[11px] uppercase tracking-wider text-text-3 font-semibold mb-1">Auszüge ({p.samples.length})</div>
                {p.samples.length === 0 ? <div className="text-[12px] text-text-3">Keine.</div> : p.samples.map(s => (
                  <SampleRow key={s.id} s={s} onDelete={() => { if (confirm('Auszug entfernen? Er fehlt dem Skript dann als Beweis.')) delSample.mutate(s.id, { onSuccess: () => toast('Auszug entfernt') }); }} />
                ))}
              </section>

              <section>
                <button onClick={() => setShowScript(v => !v)} className="flex items-center gap-1.5 text-[12px] font-semibold text-text-2">
                  {showScript ? <ChevronDown size={14} /> : <ChevronRight size={14} />} <Code2 size={14} /> Skript v{p.version}{p.model ? ` (${p.model})` : ''}
                </button>
                {showScript && <pre className="mt-2 text-[11px] leading-relaxed bg-surface-2 rounded-xl p-3 overflow-auto max-h-[50vh]"><code>{p.script}</code></pre>}
                <div className="text-[11px] text-text-3 mt-1">Erkennung über: {p.keywords.length ? p.keywords.map(k => `„${k}“`).join(', ') : '–'} · läuft in einer Sandbox ohne Datei- und Netzzugriff</div>
                <div className="text-[11px] text-text-3 mt-1">
                  Layout-Merkmale: {p.anchors.length ? p.anchors.map((a, i) => (
                    <span key={i}>{i > 0 && ' · '}<span title={`/${a.pattern}/${a.x_min != null || a.x_max != null ? ` bei x ${a.x_min ?? '…'}–${a.x_max ?? '…'} pt` : ''}`} className="underline decoration-dotted cursor-help">{a.description}</span></span>
                  )) : 'keine'}
                  <span className="block">Fehlt beim Import eines davon oder die Saldo-Probe, wird das Skript nicht benutzt und der Auszug von der KI gelesen („Layout geändert?“).</span>
                </div>
              </section>

              {p.history.length > 0 && (
                <section>
                  <button onClick={() => setShowHistory(v => !v)} className="flex items-center gap-1.5 text-[12px] font-semibold text-text-2">
                    {showHistory ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Frühere Versionen ({p.history.length})
                  </button>
                  {showHistory && (
                    <div className="mt-2 space-y-1">
                      {[...p.history].reverse().map(h => (
                        <div key={`${h.version}-${h.created_at}`} className="flex items-center justify-between gap-3 text-[12px] text-text-2">
                          <span>v{h.version} · {h.model ? shortModel(h.model) : '–'} · {dt(h.created_at)} · {h.reason}</span>
                          <button onClick={() => act('rollback', `v${h.version} wiederhergestellt und wird geprüft`, { version: h.version })} className="text-accent inline-flex items-center gap-1 hover:underline"><RotateCcw size={12} /> Wiederherstellen</button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              <div className="pt-2 border-t border-border flex justify-between items-center text-[11px] text-text-3">
                <span>Kosten bisher {usd(p.cost_usd)} · erstellt {dt(p.created_at)}{p.activated_at ? ` · freigeschaltet ${dt(p.activated_at)}` : ''}</span>
                <button onClick={() => { if (confirm(`Skript „${p.name}“ löschen? Die Auszüge bleiben als Beweismaterial erhalten.`)) del.mutate(id, { onSuccess: () => { toast('Skript gelöscht'); onClose(); } }); }} className="text-exp-red hover:underline">Skript löschen</button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Einstellungen im KI-Tab: Modelle für Gegenprüfung und Skript, Beweis-Schwelle, Stichproben. */
export function PdfAiSettingsSection() {
  const { data } = usePdfAiSettings();
  const save = useSavePdfAiSettings();
  const { toast } = useToast();
  if (!data) return null;
  const models = data.zdr_models;
  const label = (id: string) => {
    const m = models.find(x => x.id === id);
    if (!m) return id;
    return m.prompt != null && m.completion != null ? `${m.name} · ${m.prompt.toFixed(2)} / ${m.completion.toFixed(2)} $ pro 1 Mio. Token` : m.name;
  };
  const options = (current: string) => {
    const ids = models.map(m => m.id);
    return [...(ids.includes(current) ? [] : [current]), ...ids];
  };
  const persist = (patch: Parameters<typeof save.mutate>[0]) =>
    save.mutate(patch, { onSuccess: () => toast('Gespeichert'), onError: (e) => toast((e as Error).message, 'error') });
  const selectCls = 'w-full bg-surface border border-border rounded-lg px-2.5 py-2 text-[12px] text-text';
  const minVerify = data.zdr ? 2 : 1;

  return (
    <section>
      <h2 className="text-[13px] font-semibold text-text-2 uppercase tracking-wider mb-1">PDF-Import mit Gegenprüfung</h2>
      <p className="text-[12px] text-text-3 mb-3 leading-relaxed">
        {data.zdr
          ? 'Alle Modelle laufen ausschließlich bei Anbietern mit Zero Data Retention. Die Liste zeigt nur solche Modelle.'
          : 'Die Modelle laufen bei deinem gewählten KI-Anbieter. Mit einem Modell liest expenze jeden Auszug mit Saldo-Probe; Skripte, die PDFs später ohne KI lesen, lernt es erst, wenn mindestens zwei Modelle übereinstimmen.'}
      </p>
      <div className="bg-surface border border-border rounded-xl p-4 space-y-4">
        <div>
          <div className="text-[12px] text-text font-medium mb-1">Modelle für die Gegenprüfung ({minVerify}–4, möglichst aus verschiedenen Familien)</div>
          <div className="space-y-1.5">
            {data.verifyModels.map((m, i) => (
              <div key={i} className="flex gap-2">
                <select value={m} onChange={(e) => persist({ verifyModels: data.verifyModels.map((x, j) => (j === i ? e.target.value : x)) })} className={selectCls}>
                  {options(m).map(id => <option key={id} value={id}>{label(id)}</option>)}
                </select>
                {data.verifyModels.length > minVerify && (
                  <button onClick={() => persist({ verifyModels: data.verifyModels.filter((_, j) => j !== i) })} className="px-2 text-text-3 hover:text-exp-red" aria-label="Modell entfernen"><X size={14} /></button>
                )}
              </div>
            ))}
            {data.verifyModels.length < 4 && models.some(m => !data.verifyModels.includes(m.id)) && (
              <button onClick={() => persist({ verifyModels: [...data.verifyModels, models.find(m => !data.verifyModels.includes(m.id))!.id] })} className="text-[12px] text-accent hover:underline">+ Modell hinzufügen</button>
            )}
          </div>
        </div>
        <div>
          <div className="text-[12px] text-text font-medium mb-1">Modell, das die Skripte schreibt und repariert</div>
          <select value={data.scriptModel} onChange={(e) => persist({ scriptModel: e.target.value })} className={selectCls}>
            {options(data.scriptModel).map(id => <option key={id} value={id}>{label(id)}</option>)}
          </select>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block">
            <span className="text-[12px] text-text font-medium">Beweise, ab denen wir beim Import nachfragen</span>
            <input type="number" min={1} max={10} defaultValue={data.proofsRequired} onBlur={(e) => Number(e.target.value) !== data.proofsRequired && persist({ proofsRequired: Number(e.target.value) })} className={selectCls + ' mt-1'} />
          </label>
          <label className="block">
            <span className="text-[12px] text-text font-medium">Stichprobe: jeden n-ten Skript-Import gegenprüfen</span>
            <input type="number" min={0} max={100} defaultValue={data.spotCheckEvery} onBlur={(e) => Number(e.target.value) !== data.spotCheckEvery && persist({ spotCheckEvery: Number(e.target.value) })} className={selectCls + ' mt-1'} />
            <span className="text-[11px] text-text-3">0 = nie</span>
          </label>
        </div>
      </div>
    </section>
  );
}
