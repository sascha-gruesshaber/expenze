import { useState, type ComponentPropsWithoutRef } from 'react';
import { useRouter } from '@tanstack/react-router';
import { Bot, Check, Code2, Loader2 } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { ChatMessage, ChatPart, Proposal, ProposalState, ToolCallPart } from '../../api/hooks';
import { ProposalCard } from './ProposalCard';

const TOOL_LABELS: Record<string, string> = {
  queryTransactions: 'Buchungen gesucht',
  aggregate: 'Summen berechnet',
  comparePeriods: 'Zeiträume verglichen',
  findRecurring: 'Fixkosten und Abos erkannt',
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

/** Modelle streamen Markdown-Tabellen oft einzeilig; Zeilenumbrüche an Zeilengrenzen einfügen. */
function fixMarkdown(text: string): string {
  return text.replace(/\|\s*\|/g, (m) => (m.includes('\n') ? m : '|\n|'));
}

function safeParse(s: unknown): unknown {
  if (typeof s !== 'string') return s;
  try { return JSON.parse(s); } catch { return undefined; }
}

const isToolCall = (p: ChatPart): p is ToolCallPart => p.type === 'tool-call';

const hasResult = (parts: ChatPart[], id: string) => parts.some(p => p.type === 'tool-result' && p.toolCallId === id);

function scriptOf(part: ToolCallPart): string | null {
  if (part.name !== 'runAnalysis') return null;
  const args = safeParse(part.arguments) as { script?: unknown } | undefined;
  return args?.script ? String(args.script).trim() : null;
}

function toolOutput(parts: ChatPart[], part: ToolCallPart): Proposal | undefined {
  if (part.output !== undefined) return safeParse(part.output) as Proposal | undefined;
  const result = parts.find(p => p.type === 'tool-result' && p.toolCallId === part.id);
  if (result?.type === 'tool-result' && typeof result.content === 'string') return safeParse(result.content) as Proposal | undefined;
  return undefined;
}

/** Interne Links (/transactions?...) im Router öffnen statt die Seite neu zu laden. */
function MdLink({ href, children }: ComponentPropsWithoutRef<'a'>) {
  const router = useRouter();
  // „//fremde.seite“ und „/\…“ sind keine internen Pfade
  if (href && /^\/(?!\/|\\)/.test(href)) {
    return <a href={href} onClick={(e) => { e.preventDefault(); router.history.push(href); }} className="text-accent underline underline-offset-2">{children}</a>;
  }
  if (!href || !/^https:\/\//i.test(href)) return <span>{children}</span>;
  return <a href={href} target="_blank" rel="noopener noreferrer" className="text-accent underline underline-offset-2">{children}</a>;
}

export function BotAvatar() {
  return <div className="w-7 h-7 rounded-lg bg-accent/10 flex items-center justify-center shrink-0 mt-0.5"><Bot size={15} className="text-accent" /></div>;
}

export function MessageBubble({ message, onProposal }: { message: ChatMessage; onProposal: (id: string, s: ProposalState) => void }) {
  const parts = message.parts ?? [];
  const tools = parts.filter(isToolCall);
  const proposals = tools.filter(p => p.name.startsWith('propose'));
  const [scriptId, setScriptId] = useState<string | null>(null);

  if (message.role === 'user') {
    const text = parts.map(p => (p.type === 'text' ? p.content : null)).filter(Boolean).join('\n');
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-xl px-4 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap wrap-break-word bg-accent text-on-accent">{text}</div>
      </div>
    );
  }

  const scriptTool = scriptId ? tools.find(t => t.id === scriptId) : undefined;
  const script = scriptTool ? scriptOf(scriptTool) : null;

  return (
    <div className="flex gap-3">
      <BotAvatar />
      <div className="flex flex-col gap-2 min-w-0 flex-1">
        {tools.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {tools.map((p) => {
              const hasScript = !!scriptOf(p);
              const running = p.state === 'input-streaming' || p.state === 'awaiting-input'
                || (p.state !== 'complete' && p.output === undefined && !hasResult(parts, p.id));
              const cls = 'inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-accent/5 border border-accent/10 text-[11px] text-accent font-medium';
              const content = (
                <>
                  {running ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />}
                  {TOOL_LABELS[p.name] || p.name}
                  {hasScript && <Code2 size={11} className="opacity-60" />}
                </>
              );
              return hasScript ? (
                <button key={p.id} type="button" title="Skript anzeigen" onClick={() => setScriptId(scriptId === p.id ? null : p.id)} className={`${cls} hover:bg-accent/10 cursor-pointer`}>
                  {content}
                </button>
              ) : (
                <span key={p.id} className={cls}>{content}</span>
              );
            })}
          </div>
        )}
        {script && (
          <pre className="rounded-lg bg-surface-2 border border-border px-3 py-2 text-[11px] leading-snug text-text-3 overflow-x-auto max-h-72">{script}</pre>
        )}
        {parts.map((part, idx) => part.type === 'text' && part.content ? (
          <div key={idx} className="rounded-xl px-4 py-2.5 text-[13px] leading-relaxed wrap-break-word bg-surface-2 border border-border text-text chat-markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: MdLink }}>{fixMarkdown(part.content)}</ReactMarkdown>
          </div>
        ) : null)}
        {proposals.map(p => {
          const out = toolOutput(parts, p);
          if (!out || out.error || !out.proposal) return null;
          return <ProposalCard key={p.id} data={out} state={p.proposal_state} onDone={(s) => onProposal(p.id, s)} />;
        })}
      </div>
    </div>
  );
}
