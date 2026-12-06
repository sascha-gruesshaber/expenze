import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Check, MessageSquare, Pencil, Plus } from 'lucide-react';
import { useDeleteChatThread, useRenameChatThread, type ChatThreadSummary } from '../../api/hooks';
import { IconButton } from '../ui/Button';
import { ConfirmDeleteButton } from '../ui/Confirm';

export function ThreadList({ threads, activeId, onOpen, onNew, newId, className = '' }: {
  threads: ChatThreadSummary[];
  activeId?: string;
  onOpen: (id: string) => void;
  onNew: () => void;
  newId: () => string;
  className?: string;
}) {
  const del = useDeleteChatThread();
  const rename = useRenameChatThread();
  const navigate = useNavigate();
  const [editing, setEditing] = useState<string | null>(null);
  const [title, setTitle] = useState('');

  const remove = (id: string) => del.mutateAsync(id).then(() => {
    if (id === activeId) navigate({ to: '/chat', search: { thread: newId() }, replace: true });
  });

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
                <IconButton type="submit" tone="accent" title="Speichern" className="md:p-0.5"><Check size={13} /></IconButton>
              </form>
            ) : (
              <>
                <span className="flex-1 truncate" title={t.title}>{t.title}</span>
                <span className="flex items-center md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100" onClick={(e) => e.stopPropagation()}>
                  <IconButton title="Umbenennen" className="md:p-0.5" onClick={() => { setEditing(t.id); setTitle(t.title); }}><Pencil size={12} /></IconButton>
                  <ConfirmDeleteButton size={12} message={<>Unterhaltung „{t.title}“ löschen?</>} onConfirm={() => remove(t.id)} />
                </span>
              </>
            )}
          </div>
        ))}
      </div>
    </aside>
  );
}
