import { createFileRoute, Link, useNavigate, useRouter } from '@tanstack/react-router';
import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { useChat, fetchServerSentEvents } from '@tanstack/ai-react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Send, Square, Bot, Loader2, Sparkles, AlertCircle, Plus, MessageSquare, Trash2, Pencil, Check, X,
  Tags, Wand2, PiggyBank, History, ChevronDown, Code2,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  useChatThreads, useChatThread, useSaveChatThread, useDeleteChatThread, useRenameChatThread,
  invalidateTransactionData, useApiKey,
} from '../api/hooks';
import { apiPost, apiPut } from '../api/client';
import { fmtDate, formatEUR } from '../lib/format';

export const Route = createFileRoute('/chat')({
  validateSearch: (s: Record<string, unknown>): { thread?: string } => (typeof s.thread === 'string' ? { thread: s.thread } : {}),
  component: ChatPage,
});

/** Modelle streamen Markdown-Tabellen oft einzeilig; Zeilenumbrüche an Zeilengrenzen einfügen. */
function fixMarkdown(text: string): string {
  return text.replace(/\|\s*\|/g, (m) => (m.includes('\n') ? m : '|\n|'));
}

const TOOL_LABELS: Record<string, string> = {
  queryTransactions: 'Buchungen gesucht',
  aggregate: 'Summen berechnet',
  comparePeriods: 'Zeiträume verglichen',
  findRecurring: 'Abos & Fixkosten erkannt',
  findAnomalies: 'Auffälligkeiten gesucht',
  getMonthOverview: 'Monatsbilanz geladen',
  getAccounts: 'Konten geladen',
  getBudgets: 'Budgets geladen',
  proposeCategoryChange: 'Umkategorisierung vorbereitet',
  proposeRule: 'Regel vorbereitet',
  proposeBudget: 'Budget vorbereitet',
  runAnalysis: 'Analyse berechnet',
  getBalanceHistory: 'Kontostände geladen',
  getSavingsFlows: 'Sparen und Geldflüsse geladen',
};

const SUGGESTIONS = [
  'Wie lief dieser Monat im Vergleich zum Schnitt?',
  'Welche Abos und Fixkosten habe ich?',
  'Wofür gebe ich am meisten aus – und wo hat es zugenommen?',
  'Ist dir in den letzten Wochen etwas Ungewöhnliches aufgefallen?',
  'Schlag mir realistische Monatsbudgets vor',
  'An welchen Wochentagen gebe ich am meisten aus?',
];

const newId = () => crypto.randomUUID();

function ChatPage() {
  const { thread } = Route.useSearch();
  const navigate = useNavigate();
  const { data: threads, isLoading: threadsLoading } = useChatThreads();
  const [showHistory, setShowHistory] = useState(false);

  // Ohne ?thread die letzte Unterhaltung fortsetzen, sonst eine neue beginnen
  useEffect(() => {
    if (thread || threadsLoading) return;
    navigate({ to: '/chat', search: { thread: threads?.[0]?.id ?? newId() }, replace: true });
  }, [thread, threads, threadsLoading, navigate]);

  const open = (id: string) => { setShowHistory(false); navigate({ to: '/chat', search: { thread: id } }); };

  return (
    <div className="flex h-[calc(100dvh-65px)] -m-4 md:-m-6">
      <ThreadList
        threads={threads ?? []}
        activeId={thread}
        onOpen={open}
        onNew={() => open(newId())}
        className={`${showHistory ? 'flex' : 'hidden'} md:flex`}
      />
      <div className="flex-1 min-w-0 flex flex-col">
        <div className="md:hidden flex items-center gap-2 px-4 py-2 border-b border-border">
          <button onClick={() => setShowHistory(v => !v)} className="flex items-center gap-1.5 text-[12px] text-text-2">
            <History size={14} /> Verlauf <ChevronDown size={12} className={showHistory ? 'rotate-180' : ''} />
          </button>
          <button onClick={() => open(newId())} className="ml-auto flex items-center gap-1 text-[12px] text-accent"><Plus size={14} /> Neu</button>
        </div>
        {thread ? <ThreadLoader key={thread} threadId={thread} /> : <div className="flex-1" />}
      </div>
    </div>
  );
}

function ThreadList({ threads, activeId, onOpen, onNew, className = '' }: {
  threads: { id: string; title: string; updated_at: string }[];
  activeId?: string;
  onOpen: (id: string) => void;
  onNew: () => void;
  className?: string;
}) {
  const del = useDeleteChatThread();
  const rename = useRenameChatThread();
  const navigate = useNavigate();
  const [editing, setEditing] = useState<string | null>(null);
  const [title, setTitle] = useState('');

  return (
    <aside className={`${className} absolute md:static z-20 inset-x-0 top-[105px] md:top-auto bottom-0 md:w-64 shrink-0 flex-col border-r border-border bg-surface`}>
      <div className="p-3">
        <button onClick={onNew} className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-border text-[13px] text-text-2 hover:bg-surface-2 hover:text-text transition-colors">
          <Plus size={14} /> Neue Unterhaltung
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-2 pb-3 space-y-0.5">
        {threads.length === 0 && <div className="text-[12px] text-text-3 px-3 py-2">Noch keine Unterhaltungen</div>}
        {threads.map(t => (
          <div key={t.id} className={`group flex items-center gap-1 rounded-lg px-2.5 py-2 text-[13px] cursor-pointer ${t.id === activeId ? 'bg-accent/10 text-text' : 'text-text-2 hover:bg-surface-2'}`} onClick={() => editing !== t.id && onOpen(t.id)}>
            <MessageSquare size={13} className="shrink-0 text-text-3" />
            {editing === t.id ? (
              <form className="flex-1 flex gap-1" onSubmit={(e) => { e.preventDefault(); if (title.trim()) rename.mutate({ id: t.id, title }); setEditing(null); }}>
                <input autoFocus value={title} onChange={e => setTitle(e.target.value)} onKeyDown={e => e.key === 'Escape' && setEditing(null)} className="flex-1 min-w-0 bg-surface border border-border rounded px-1.5 py-0.5 text-[12px]" />
                <button type="submit" aria-label="Speichern"><Check size={13} /></button>
              </form>
            ) : (
              <>
                <span className="flex-1 truncate" title={t.title}>{t.title}</span>
                <button aria-label="Umbenennen" className="md:opacity-0 md:group-hover:opacity-100 p-1.5 md:p-0.5 text-text-3 hover:text-text" onClick={(e) => { e.stopPropagation(); setEditing(t.id); setTitle(t.title); }}><Pencil size={12} /></button>
                <button aria-label="Löschen" className="md:opacity-0 md:group-hover:opacity-100 p-1.5 md:p-0.5 text-text-3 hover:text-exp-red" onClick={(e) => {
                  e.stopPropagation();
                  if (!confirm(`„${t.title}“ löschen?`)) return;
                  del.mutate(t.id);
                  if (t.id === activeId) navigate({ to: '/chat', search: { thread: newId() }, replace: true });
                }}><Trash2 size={12} /></button>
              </>
            )}
          </div>
        ))}
      </div>
    </aside>
  );
}

function ThreadLoader({ threadId }: { threadId: string }) {
  const { data, isLoading, isError, refetch, isFetching } = useChatThread(threadId);
  if (isLoading) return <div className="flex-1 flex items-center justify-center text-text-3"><Loader2 className="animate-spin" size={18} /></div>;
  // Ohne geladenen Verlauf nicht weiterschreiben: Die nächste Antwort würde ihn überschreiben
  if (isError || !data) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 text-text-3 text-[13px]">
        Die Unterhaltung konnte nicht geladen werden.
        <button onClick={() => refetch()} disabled={isFetching} className="px-3 py-1.5 rounded-lg border border-border text-text-2 hover:bg-surface-2 disabled:opacity-50">
          Erneut versuchen
        </button>
      </div>
    );
  }
  return <ChatView threadId={threadId} initialMessages={data.messages ?? []} />;
}

/** Wie apiFetch: Sitzung mitsenden, abgelaufene Sitzung führt zur Anmeldung statt zu „API-Key abgelehnt“. */
const chatFetch: typeof fetch = async (input, init) => {
  const res = await fetch(input, { ...init, credentials: 'include' });
  if (res.status === 401) {
    window.location.href = '/login';
    throw new Error('Nicht angemeldet');
  }
  return res;
};

/**
 * Was gespeichert wird: keine Tool-Aufrufe ohne Ergebnis (abgebrochene oder gescheiterte Antwort) und keine
 * leeren Antworten. Sonst hängt der Verlauf beim nächsten Senden an einem offenen Tool-Aufruf.
 */
function messagesToSave(messages: any[]): any[] {
  return messages
    .map(m => m.role !== 'assistant' || !Array.isArray(m.parts) ? m : {
      ...m,
      parts: m.parts.filter((p: any) => p.type !== 'tool-call'
        || p.output !== undefined
        || m.parts.some((r: any) => r.type === 'tool-result' && r.toolCallId === p.id)),
    })
    .filter(m => m.role !== 'assistant' || !Array.isArray(m.parts) || m.parts.some((p: any) => p.type !== 'text' || String(p.content || '').trim()));
}

function ChatView({ threadId, initialMessages }: { threadId: string; initialMessages: any[] }) {
  const [input, setInput] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const save = useSaveChatThread();
  const { data: apiKey } = useApiKey();

  const { messages, sendMessage, isLoading, stop, error, setMessages } = useChat({
    connection: fetchServerSentEvents('/api/chat', { fetchClient: chatFetch }),
    threadId,
    initialMessages,
  });

  // Nach jeder abgeschlossenen Antwort speichern
  const savedCount = useRef(initialMessages.length);
  const wasLoading = useRef(false);
  useEffect(() => {
    if (wasLoading.current && !isLoading && messages.length > 0) {
      const clean = messagesToSave(messages as any[]);
      if (clean.length > 0) save.mutate({ id: threadId, messages: clean });
      savedCount.current = messages.length;
    }
    wasLoading.current = isLoading;
  }, [isLoading]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages]);
  useEffect(() => { inputRef.current?.focus(); }, []);

  /** Ergebnis einer Vorschlagskarte im Verlauf vermerken (übersteht Reload). */
  // Über eine Ref: Zwei Karten kurz nacheinander sehen sonst beide den alten Stand, die zweite überschreibt die erste
  const messagesRef = useRef<any[]>(messages as any[]);
  messagesRef.current = messages as any[];
  const markProposal = useCallback((toolCallId: string, state: 'applied' | 'dismissed') => {
    const next = messagesRef.current.map((m: any) => ({
      ...m,
      parts: m.parts.map((p: any) => (p.type === 'tool-call' && p.id === toolCallId ? { ...p, proposal_state: state } : p)),
    }));
    messagesRef.current = next;
    setMessages(next as any);
    save.mutate({ id: threadId, messages: messagesToSave(next) });
  }, [setMessages, save, threadId]);

  function submit(text: string) {
    if (!text.trim() || isLoading) return;
    sendMessage(text.trim());
    setInput('');
  }

  const hasMessages = messages.length > 0;
  const noKey = apiKey && !apiKey.hasKey;

  return (
    <>
      <div ref={scrollRef} className="flex-1 overflow-y-auto">
        {!hasMessages ? (
          <div className="flex flex-col items-center justify-center min-h-full px-6 py-10">
            <div className="w-12 h-12 rounded-2xl bg-accent/10 flex items-center justify-center mb-4">
              <Sparkles size={24} className="text-accent" />
            </div>
            <h2 className="font-heading font-bold text-lg text-text mb-1">Frag deine Finanzen</h2>
            <p className="text-[13px] text-text-3 mb-8 text-center max-w-md">
              Ich rechne mit deinen echten Buchungen, erkenne Abos und Auffälligkeiten und bereite Änderungen vor – du entscheidest, was übernommen wird.
            </p>
            {noKey && (
              <div className="mb-6 text-[13px] text-exp-amber bg-exp-amber/10 border border-exp-amber/20 rounded-xl px-4 py-2.5">
                Für den Assistenten richte zuerst einen KI-Anbieter in den <Link to="/settings" search={{} as any} className="underline">Einstellungen</Link> ein.
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full max-w-xl">
              {SUGGESTIONS.map((s) => (
                <button key={s} onClick={() => submit(s)} disabled={!!noKey}
                  className="text-left px-4 py-3 rounded-xl border border-border bg-surface hover:bg-surface-2 hover:border-border-2 transition-all text-[13px] text-text-2 hover:text-text cursor-pointer disabled:opacity-50">
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="max-w-3xl mx-auto px-4 md:px-6 py-6 space-y-5">
            {messages.map((message: any) => (
              <MessageBubble key={message.id} message={message} onProposal={markProposal} />
            ))}
            {isLoading && messages[messages.length - 1]?.role !== 'assistant' && (
              <div className="flex gap-3">
                <div className="w-7 h-7 rounded-lg bg-accent/10 flex items-center justify-center shrink-0 mt-0.5"><Bot size={15} className="text-accent" /></div>
                <div className="flex items-center gap-2 text-[13px] text-text-3"><Loader2 size={14} className="animate-spin" /> Denke nach …</div>
              </div>
            )}
          </div>
        )}
      </div>

      {error && !noKey && (
        <div className="px-6 pb-2 max-w-3xl mx-auto w-full">
          <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-red-500/8 border border-red-500/20 text-[13px] text-red-400">
            <AlertCircle size={14} className="shrink-0" /> {chatErrorText(error)}
          </div>
        </div>
      )}

      {noKey && hasMessages && (
        <div className="px-6 pb-2 max-w-3xl mx-auto w-full">
          <div className="text-[13px] text-exp-amber bg-exp-amber/10 border border-exp-amber/20 rounded-xl px-4 py-2.5">
            Für den Assistenten richte zuerst einen KI-Anbieter in den <Link to="/settings" search={{} as any} className="underline">Einstellungen</Link> ein.
          </div>
        </div>
      )}

      <div className="border-t border-border bg-surface px-4 md:px-6 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <form onSubmit={(e) => { e.preventDefault(); submit(input); }} className="max-w-3xl mx-auto flex gap-2">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(input); } }}
            placeholder={noKey ? 'Erst einen API-Key in den Einstellungen hinterlegen' : 'Frage zu deinen Finanzen …'}
            rows={1}
            className="flex-1 resize-none rounded-xl border border-border bg-surface-2 px-4 py-3 text-[13px] text-text placeholder:text-text-3 focus:outline-hidden focus:border-accent/40 focus:ring-1 focus:ring-accent/20 transition-colors"
            style={{ minHeight: '44px', maxHeight: '120px' }}
            disabled={isLoading || !!noKey}
          />
          {isLoading ? (
            <button type="button" onClick={stop} title="Stopp"
              className="h-[44px] w-[44px] rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 hover:bg-red-500/20 transition-colors flex items-center justify-center shrink-0 cursor-pointer">
              <Square size={16} fill="currentColor" />
            </button>
          ) : (
            <button type="submit" disabled={!input.trim() || !!noKey} title="Senden"
              className="h-[44px] w-[44px] rounded-xl bg-accent text-white hover:bg-accent/90 transition-colors flex items-center justify-center shrink-0 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer">
              <Send size={16} />
            </button>
          )}
        </form>
      </div>
    </>
  );
}

/** Interne Links (/transactions?...) im Router öffnen statt Seite neu zu laden. */
function MdLink({ href, children }: { href?: string; children?: React.ReactNode }) {
  const router = useRouter();
  // „//fremde.seite“ und „/\\…“ sind keine internen Pfade
  if (href && /^\/(?!\/|\\)/.test(href)) {
    return <a href={href} onClick={(e) => { e.preventDefault(); router.history.push(href); }} className="text-accent underline underline-offset-2">{children}</a>;
  }
  if (!href || !/^https:\/\//i.test(href)) return <span>{children}</span>;
  return <a href={href} target="_blank" rel="noopener noreferrer" className="text-accent underline underline-offset-2">{children}</a>;
}

function toolOutput(message: any, part: any): any {
  if (part.output !== undefined) return typeof part.output === 'string' ? safeParse(part.output) : part.output;
  const result = message.parts.find((p: any) => p.type === 'tool-result' && p.toolCallId === part.id);
  if (result && typeof result.content === 'string') return safeParse(result.content);
  return undefined;
}
function safeParse(s: string) { try { return JSON.parse(s); } catch { return undefined; } }

function MessageBubble({ message, onProposal }: { message: any; onProposal: (id: string, s: 'applied' | 'dismissed') => void }) {
  const isUser = message.role === 'user';
  const parts: any[] = message.parts ?? [];
  const tools = parts.filter(p => p.type === 'tool-call');
  const proposals = tools.filter(p => p.name?.startsWith('propose'));
  const [scriptId, setScriptId] = useState<string | null>(null);

  if (isUser) {
    const text = parts.filter(p => p.type === 'text').map(p => p.content).join('\n');
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-xl px-4 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap wrap-break-word bg-accent text-white">{text}</div>
      </div>
    );
  }

  return (
    <div className="flex gap-3">
      <div className="w-7 h-7 rounded-lg bg-accent/10 flex items-center justify-center shrink-0 mt-0.5"><Bot size={15} className="text-accent" /></div>
      <div className="flex flex-col gap-2 min-w-0 flex-1">
        {tools.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {tools.map((p) => {
              const hasScript = p.name === 'runAnalysis' && !!safeParse(p.arguments)?.script;
              const Tag = hasScript ? 'button' : 'span';
              return (
                <Tag key={p.id} {...(hasScript ? { type: 'button', onClick: () => setScriptId(scriptId === p.id ? null : p.id), title: 'Skript anzeigen' } : {})}
                  className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-accent/5 border border-accent/10 text-[11px] text-accent font-medium ${hasScript ? 'hover:bg-accent/10 cursor-pointer' : ''}`}>
                  {p.state === 'input-streaming' || p.state === 'awaiting-input' || (p.state !== 'complete' && p.output === undefined && !parts.some(x => x.type === 'tool-result' && x.toolCallId === p.id))
                    ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />}
                  {TOOL_LABELS[p.name] || p.name}
                  {hasScript && <Code2 size={11} className="opacity-60" />}
                </Tag>
              );
            })}
          </div>
        )}
        {scriptId && (() => {
          const p = tools.find(t => t.id === scriptId);
          const script = p && safeParse(p.arguments)?.script;
          return script ? (
            <pre className="rounded-lg bg-surface-2 border border-border px-3 py-2 text-[11px] leading-snug text-text-muted overflow-x-auto max-h-72">{String(script).trim()}</pre>
          ) : null;
        })()}
        {parts.map((part, idx) => part.type === 'text' && part.content ? (
          <div key={idx} className="rounded-xl px-4 py-2.5 text-[13px] leading-relaxed wrap-break-word bg-surface-2 border border-border text-text chat-markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: MdLink as any }}>{fixMarkdown(part.content)}</ReactMarkdown>
          </div>
        ) : null)}
        {proposals.map(p => {
          const out = toolOutput(message, p);
          if (!out || out.error || !out.proposal) return null;
          return <ProposalCard key={p.id} data={out} state={p.proposal_state} onDone={(s) => onProposal(p.id, s)} />;
        })}
      </div>
    </div>
  );
}

// ── Vorschlagskarten ────────────────────────────────────────────────

const FIELD_LABELS: Record<string, string> = {
  counterparty: 'Empfänger', description: 'Beschreibung', counterparty_iban: 'IBAN', creditor_id: 'Gläubiger-ID',
};
const TYPE_LABELS: Record<string, string> = { keyword: 'enthält', exact: 'ist genau', regex: 'passt auf' };

function ProposalCard({ data, state, onDone }: { data: any; state?: 'applied' | 'dismissed'; onDone: (s: 'applied' | 'dismissed') => void }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [applyPreview, setApplyPreview] = useState<number | null>(null);

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true); setErr(null);
    try {
      const msg = await fn();
      if (msg) setResult(msg);
      invalidateTransactionData(qc);
      qc.invalidateQueries({ queryKey: ['budgets'] });
      qc.invalidateQueries({ queryKey: ['categoryRules'] });
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const icon = data.proposal === 'rule' ? <Wand2 size={14} /> : data.proposal === 'budget' ? <PiggyBank size={14} /> : <Tags size={14} />;
  const done = state === 'applied';
  const dismissed = state === 'dismissed';

  let title: React.ReactNode = null;
  let body: React.ReactNode = null;
  let action: { label: string; fn: () => Promise<string | void>; disabled?: boolean } | null = null;

  if (data.proposal === 'category_change') {
    title = <>{data.count} {data.count === 1 ? 'Buchung' : 'Buchungen'} → <b>{data.new_category}</b></>;
    body = (
      <>
        {!data.category_exists && <div className="text-[12px] text-text-3">Die Kategorie wird neu angelegt.</div>}
        {data.locked > 0 && <div className="text-[12px] text-exp-amber">{data.locked} davon hast du selbst festgelegt – sie werden überschrieben.</div>}
        <SampleList samples={data.samples} more={data.count - data.samples.length} />
      </>
    );
    action = {
      label: 'Übernehmen',
      disabled: data.count === 0,
      fn: async () => {
        await apiPost('/transactions/bulk', { ids: data.ids, category: data.new_category });
        onDone('applied');
      },
    };
  } else if (data.proposal === 'rule') {
    const r = data.rule;
    title = <>Regel: {FIELD_LABELS[r.match_field] || r.match_field} {TYPE_LABELS[r.match_type] || r.match_type} „{r.pattern}“ → <b>{r.category}</b></>;
    body = (
      <>
        <div className="text-[12px] text-text-3">
          Trifft {data.matches} bestehende Buchungen{data.differing ? `, davon ${data.differing} mit anderer Kategorie` : ''}{data.locked ? ` (${data.locked} von Hand festgelegte bleiben)` : ''}. Gilt für alle künftigen Importe.
          {data.category_exists === false ? ` Die Kategorie „${data.rule?.category}“ wird neu angelegt.` : ''}
        </div>
        {data.already_exists && <div className="text-[12px] text-exp-amber">Eine gleiche Regel gibt es schon.</div>}
        <SampleList samples={data.samples} more={data.matches - data.samples.length} />
        {done && applyPreview !== null && applyPreview > 0 && !result && (
          <button disabled={busy} onClick={() => run(async () => {
            const r2: any = await apiPost('/category-rules/apply', {});
            return `${r2.changed} Buchungen neu zugeordnet.`;
          })} className="self-start text-[12px] px-3 py-1.5 rounded-lg border border-border hover:bg-surface-2">
            Regeln jetzt auf {applyPreview} offene Buchungen anwenden
          </button>
        )}
      </>
    );
    action = {
      label: 'Regel anlegen',
      disabled: data.already_exists,
      fn: async () => {
        await apiPost('/category-rules', { ...r, priority: 50 });
        const dry: any = await apiPost('/category-rules/apply', { dry_run: true });
        setApplyPreview(dry.changed);
        onDone('applied');
      },
    };
  } else if (data.proposal === 'budget') {
    title = <>Budget für <b>{data.category}</b>: {formatEUR(data.amount, { decimals: Number.isInteger(data.amount) ? 0 : 2 })} im Monat</>;
    body = (
      <div className="text-[12px] text-text-3">
        Schnitt der letzten 6 Monate: {formatEUR(data.avg, { decimals: 0 })}
        {data.current_budget ? ` · bisher ${formatEUR(data.current_budget, { decimals: 0 })}` : ''}
      </div>
    );
    action = {
      label: data.current_budget ? 'Budget ändern' : 'Budget setzen',
      fn: async () => {
        await apiPut('/budgets', { category: data.category, amount: data.amount });
        onDone('applied');
      },
    };
  }

  return (
    <div className={`rounded-xl border px-4 py-3 flex flex-col gap-2 ${done ? 'border-accent/30 bg-accent/5' : 'border-border bg-surface'} ${dismissed ? 'opacity-60' : ''}`}>
      <div className="flex items-start gap-2 text-[13px] text-text">
        <span className="mt-0.5 text-accent">{icon}</span>
        <div className="flex-1">{title}</div>
      </div>
      {data.reason && <div className="text-[12px] text-text-2 italic">{data.reason}</div>}
      {body}
      {err && <div className="text-[12px] text-exp-red">{err}</div>}
      {result && <div className="text-[12px] text-accent">{result}</div>}
      {!done && !dismissed && action && (
        <div className="flex gap-2 pt-1">
          <button disabled={busy || action.disabled} onClick={() => run(action!.fn)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-accent text-white text-[12px] font-medium hover:bg-accent/90 disabled:opacity-40">
            {busy ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />} {action.label}
          </button>
          <button disabled={busy} onClick={() => onDone('dismissed')} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-[12px] text-text-2 hover:bg-surface-2">
            <X size={12} /> Verwerfen
          </button>
        </div>
      )}
      {done && <div className="text-[12px] text-accent flex items-center gap-1"><Check size={12} /> Übernommen</div>}
      {dismissed && <div className="text-[12px] text-text-3">Verworfen</div>}
    </div>
  );
}

function SampleList({ samples, more }: { samples: any[]; more: number }) {
  const rows = useMemo(() => samples ?? [], [samples]);
  if (!rows.length) return null;
  return (
    <div className="rounded-lg border border-border/60 divide-y divide-border/60 text-[12px]">
      {rows.map((s) => (
        <div key={s.id} className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 px-2.5 py-1.5">
          {/* Schmal: Empfänger in eigener Zeile, darunter Datum und Betrag */}
          <span className="order-first sm:order-none basis-full sm:basis-auto sm:flex-1 min-w-0 break-words sm:truncate text-text-2">{s.counterparty || '—'}</span>
          <span className="order-first text-text-3 flex-1 sm:flex-none sm:w-[72px] shrink-0">{fmtDate(s.bu_date)}</span>
          {s.category && <span className="hidden sm:inline text-text-3 truncate max-w-[110px]">{s.category}</span>}
          <span className={`tabular-nums shrink-0 ${s.direction === 'credit' ? 'text-accent' : 'text-text'}`}>
            {s.direction === 'credit' ? '+' : '−'}{formatEUR(s.amount)}
          </span>
        </div>
      ))}
      {more > 0 && <div className="px-2.5 py-1.5 text-text-3">… und {more} weitere</div>}
    </div>
  );
}

/** Technische Fehler (HTTP-Status, Netzwerk) in verständliche deutsche Hinweise übersetzen. */
function chatErrorText(error: Error): string {
  const m = error.message || '';
  if (/401|403|api.?key|unauthori/i.test(m)) return 'Der API-Key wurde abgelehnt. Bitte in den Einstellungen prüfen.';
  if (/402|credit|insufficient/i.test(m)) return 'Beim KI-Anbieter ist kein Guthaben mehr vorhanden.';
  if (/429|rate/i.test(m)) return 'Zu viele Anfragen in kurzer Zeit. Bitte gleich noch einmal versuchen.';
  if (/failed to fetch|network|load failed/i.test(m)) return 'Keine Verbindung zum Server. Bitte Verbindung prüfen und erneut senden.';
  if (/HTTP error|status/i.test(m)) return 'Der Assistent konnte die Anfrage nicht beantworten. Bitte erneut versuchen.';
  return m || 'Ein Fehler ist aufgetreten';
}
