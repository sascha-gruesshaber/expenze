import { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { MessageCircle, Search } from 'lucide-react';
import { useFilters } from '../../lib/filterContext';
import { keepGlobalSearch, txSearch } from '../../lib/urlState';
import { useClickOutside } from '../../lib/useClickOutside';
import { offerChatDraft } from '../../lib/chatDraft';

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * „Suchen oder fragen“ in der Kopfzeile: Enter sucht in den Buchungen, die zweite Zeile übergibt den Text
 * als Frage an eine neue Unterhaltung mit dem KI-Assistenten. Dort steht er nur im Eingabefeld; abgeschickt
 * wird er erst von dir.
 */
export function QuickSearch() {
  const navigate = useNavigate();
  const { filters } = useFilters();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useClickOutside(box, () => setOpen(false), open);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Unter lg ist das Feld ausgeblendet: Dann gehört das Kürzel dem Browser
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && input.current?.offsetParent) {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const query = text.trim();
  const done = () => { setText(''); setOpen(false); input.current?.blur(); };
  const actions = [
    {
      icon: Search,
      label: 'In den Buchungen suchen',
      run: () => navigate({ to: '/transactions', search: txSearch({ search: query }, filters.account) }),
    },
    {
      icon: MessageCircle,
      label: 'Den KI-Assistenten fragen',
      // Eine neue Unterhaltung: Die Frage soll nicht an einem alten Verlauf hängen
      run: () => { offerChatDraft(query); navigate({ to: '/chat', search: (prev) => ({ ...keepGlobalSearch(prev), thread: crypto.randomUUID() }) }); },
    },
  ];

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') { done(); return; }
    if (!query) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setPick((p) => (p + 1) % actions.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      actions[pick].run();
      done();
    }
  }

  return (
    <div ref={box} className="relative hidden lg:block w-[280px]">
      <label className="flex items-center gap-2.5 h-9 px-3 rounded-xl bg-sunk border border-transparent text-text-3 focus-within:border-border-2 focus-within:text-text-2 transition-colors">
        <Search size={15} strokeWidth={1.75} className="shrink-0" />
        <input
          ref={input}
          value={text}
          onChange={(e) => { setText(e.target.value); setOpen(true); setPick(0); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder="Suchen oder fragen"
          aria-label="Suchen oder fragen"
          role="combobox"
          aria-expanded={open && !!query}
          aria-controls="quick-search-actions"
          aria-activedescendant={open && query ? `quick-search-action-${pick}` : undefined}
          className="flex-1 min-w-0 bg-transparent outline-hidden text-[13px] text-text placeholder:text-text-3"
        />
        {!text && <kbd className="shrink-0 font-body text-[11px] text-text-3 border border-border-2 rounded-md px-1.5 leading-[18px]">{isMac ? '⌘K' : 'Strg K'}</kbd>}
      </label>
      {open && query && (
        <div id="quick-search-actions" role="listbox" className="absolute right-0 left-0 top-[calc(100%+6px)] z-50 p-1.5 bg-surface border border-border-2 rounded-xl shadow-lg animate-dropdown">
          {actions.map((a, i) => (
            <button
              key={a.label}
              id={`quick-search-action-${i}`}
              role="option"
              aria-selected={pick === i}
              onMouseEnter={() => setPick(i)}
              onClick={() => { a.run(); done(); }}
              className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-[13px] cursor-pointer ${pick === i ? 'bg-surface-2 text-text' : 'text-text-2'}`}
            >
              <a.icon size={15} strokeWidth={1.75} className="shrink-0 text-text-3" />
              <span className="flex-1 min-w-0">
                {a.label}
                <span className="block text-[12px] text-text-3 truncate">„{query}“</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
