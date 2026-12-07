import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useState, useRef, useEffect, useCallback } from 'react';
import { useChat, fetchServerSentEvents } from '@tanstack/ai-react';
import { Send, Square, Sparkles, Plus, History, ChevronDown } from 'lucide-react';
import {
  useChatThreads, useChatThread, useSaveChatThread, useApiKey,
  type ChatMessage, type ProposalState,
} from '../api/hooks';
import { ThreadList } from '../components/chat/ThreadList';
import { BotAvatar, MessageBubble } from '../components/chat/MessageBubble';
import { AiSetupHint } from '../components/AiSetupHint';
import { Notice } from '../components/ui/Notice';
import { Loading } from '../components/ui/States';
import { Button } from '../components/ui/Button';
import { chatErrorText } from '../lib/chatErrors';
import { clearChatDraft, onChatDraft, peekChatDraft } from '../lib/chatDraft';

export const Route = createFileRoute('/chat')({
  validateSearch: (s: Record<string, unknown>): { thread?: string } => (typeof s.thread === 'string' ? { thread: s.thread } : {}),
  component: ChatPage,
});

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
        newId={newId}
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

function ThreadLoader({ threadId }: { threadId: string }) {
  const { data, isLoading, isError, refetch, isFetching } = useChatThread(threadId);
  if (isLoading) return <Loading className="flex-1" />;
  // Ohne geladenen Verlauf nicht weiterschreiben: Die nächste Antwort würde ihn überschreiben
  if (isError || !data) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 text-text-3 text-[13px]">
        Die Unterhaltung konnte nicht geladen werden.
        <Button variant="secondary" size="sm" busy={isFetching} onClick={() => refetch()}>Erneut versuchen</Button>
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
    throw new Error('Bitte melde dich neu an.');
  }
  return res;
};

/**
 * Was gespeichert wird: keine Tool-Aufrufe ohne Ergebnis (abgebrochene oder gescheiterte Antwort) und keine
 * leeren Antworten. Sonst hängt der Verlauf beim nächsten Senden an einem offenen Tool-Aufruf.
 */
function messagesToSave(messages: readonly ChatMessage[]): ChatMessage[] {
  return messages
    .map(m => m.role !== 'assistant' || !Array.isArray(m.parts) ? m : {
      ...m,
      parts: m.parts.filter(p => p.type !== 'tool-call'
        || p.output !== undefined
        || m.parts.some(r => r.type === 'tool-result' && r.toolCallId === p.id)),
    })
    .filter(m => m.role !== 'assistant' || !Array.isArray(m.parts) || m.parts.some(p => p.type !== 'text' || p.content.trim()));
}

function ChatView({ threadId, initialMessages }: { threadId: string; initialMessages: ChatMessage[] }) {
  const [input, setInput] = useState(peekChatDraft);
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
  const wasLoading = useRef(false);
  useEffect(() => {
    if (wasLoading.current && !isLoading && messages.length > 0) {
      const clean = messagesToSave(messages);
      if (clean.length > 0) save.mutate({ id: threadId, messages: clean });
    }
    wasLoading.current = isLoading;
  }, [isLoading]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages]);
  useEffect(() => { inputRef.current?.focus(); }, []);
  // Frage aus der Suche in der Kopfzeile: steht im Eingabefeld, abgeschickt wird sie erst von dir
  useEffect(() => {
    clearChatDraft();
    return onChatDraft(() => {
      setInput(peekChatDraft());
      clearChatDraft();
      inputRef.current?.focus();
    });
  }, []);

  // Ergebnis einer Vorschlagskarte im Verlauf vermerken (übersteht Reload). Über eine Ref, sonst sehen
  // zwei Karten kurz nacheinander beide den alten Stand und die zweite überschreibt die erste.
  const messagesRef = useRef<readonly ChatMessage[]>(messages);
  messagesRef.current = messages;
  const markProposal = useCallback((toolCallId: string, state: ProposalState) => {
    const next: ChatMessage[] = messagesRef.current.map(m => ({
      ...m,
      parts: m.parts.map(p => (p.type === 'tool-call' && p.id === toolCallId ? { ...p, proposal_state: state } : p)),
    }));
    messagesRef.current = next;
    setMessages(next);
    save.mutate({ id: threadId, messages: messagesToSave(next) });
  }, [setMessages, save, threadId]);

  function submit(text: string) {
    if (!text.trim() || isLoading) return;
    sendMessage(text.trim());
    setInput('');
  }

  const hasMessages = messages.length > 0;
  const noKey = !!apiKey && !apiKey.hasKey;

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
              Frag nach Ausgaben, Abos oder Auffälligkeiten. Änderungen schlage ich nur vor, du entscheidest.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full max-w-xl">
              {SUGGESTIONS.map((s) => (
                <button key={s} onClick={() => submit(s)} disabled={noKey}
                  className="text-left px-4 py-3 rounded-xl border border-border bg-surface hover:bg-surface-2 hover:border-border-2 transition-all text-[13px] text-text-2 hover:text-text cursor-pointer disabled:opacity-50">
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="max-w-3xl mx-auto px-4 md:px-6 py-6 space-y-5">
            {messages.map((message) => (
              <MessageBubble key={message.id} message={message} onProposal={markProposal} />
            ))}
            {isLoading && messages[messages.length - 1]?.role !== 'assistant' && (
              <div className="flex gap-3">
                <BotAvatar />
                <Loading inline label="Denke nach…" className="text-[13px]" />
              </div>
            )}
          </div>
        )}
      </div>

      {(noKey || error) && (
        <div className="px-4 md:px-6 pb-2 max-w-3xl mx-auto w-full">
          {noKey
            ? <AiSetupHint what="den Assistenten" />
            : error && <Notice tone="error">{chatErrorText(error)}</Notice>}
        </div>
      )}

      <div className="border-t border-border bg-surface px-4 md:px-6 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <form onSubmit={(e) => { e.preventDefault(); submit(input); }} className="max-w-3xl mx-auto flex gap-2">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(input); } }}
            placeholder={noKey ? 'Erst einen KI-Anbieter einrichten (Einstellungen)' : 'Frage zu deinen Finanzen…'}
            rows={1}
            className="flex-1 resize-none rounded-xl border border-border bg-surface-2 px-4 py-3 text-[13px] text-text placeholder:text-text-3 focus:outline-hidden focus:border-accent/40 focus:ring-1 focus:ring-accent/20 transition-colors"
            style={{ minHeight: '44px', maxHeight: '120px' }}
            disabled={isLoading || noKey}
          />
          {isLoading ? (
            <button type="button" onClick={stop} title="Stopp" aria-label="Stopp"
              className="h-[44px] w-[44px] rounded-xl bg-exp-red/10 border border-exp-red/20 text-exp-red hover:bg-exp-red/20 transition-colors flex items-center justify-center shrink-0 cursor-pointer">
              <Square size={16} fill="currentColor" />
            </button>
          ) : (
            <button type="submit" disabled={!input.trim() || noKey} title="Senden" aria-label="Senden"
              className="h-[44px] w-[44px] rounded-xl bg-accent text-on-accent hover:bg-accent-2 transition-colors flex items-center justify-center shrink-0 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer">
              <Send size={16} />
            </button>
          )}
        </form>
      </div>
    </>
  );
}
