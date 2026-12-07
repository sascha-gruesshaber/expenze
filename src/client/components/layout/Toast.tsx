import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface ToastAction {
  label: string;
  onClick: () => void;
}

interface ToastOptions {
  /** Knöpfe im Toast, z. B. „Rückgängig“; Toast bleibt dann länger stehen */
  actions?: ToastAction[];
  duration?: number;
}

interface ToastState {
  id: number;
  message: string;
  type: 'success' | 'error';
  actions: ToastAction[];
  visible: boolean;
}

interface ToastContextValue {
  toast: (message: string, type?: 'success' | 'error', opts?: ToastOptions) => void;
  /** Fehlermeldung aus einer Ausnahme, ohne „Fehler:“ davor (der Toast ist schon rot) */
  toastError: (err: unknown, prefix?: string) => void;
}

const ToastContext = createContext<ToastContextValue>({ toast: () => {}, toastError: () => {} });

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ToastState>({ id: 0, message: '', type: 'success', actions: [], visible: false });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const hide = useCallback(() => setState((s) => ({ ...s, visible: false })), []);

  const toast = useCallback((message: string, type: 'success' | 'error' = 'success', opts: ToastOptions = {}) => {
    clearTimeout(timer.current);
    const actions = opts.actions ?? [];
    setState((s) => ({ id: s.id + 1, message, type, actions, visible: true }));
    timer.current = setTimeout(hide, opts.duration ?? (actions.length ? 8000 : 3000));
  }, [hide]);

  const toastError = useCallback((err: unknown, prefix?: string) => {
    const msg = (err as Error)?.message || 'Das hat nicht geklappt';
    toast(prefix ? `${prefix}: ${msg}` : msg, 'error');
  }, [toast]);

  // Fehler aus Änderungen ohne eigene Meldung (siehe main.tsx)
  useEffect(() => {
    const onError = (e: Event) => toast(String((e as CustomEvent).detail), 'error');
    window.addEventListener('app:error', onError);
    return () => window.removeEventListener('app:error', onError);
  }, [toast]);

  const interactive = state.visible && state.actions.length > 0;

  return (
    <ToastContext.Provider value={{ toast, toastError }}>
      {children}
      <div
        role="status"
        aria-live="polite"
        onMouseEnter={() => interactive && clearTimeout(timer.current)}
        onMouseLeave={() => interactive && (timer.current = setTimeout(hide, 3000))}
        className={`fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:bottom-6 right-6 left-6 sm:left-auto sm:max-w-lg px-4 py-3 bg-surface border border-border shadow-card-hover rounded-xl text-[13px] font-medium z-100 transition-all flex flex-wrap items-center gap-x-3 gap-y-1.5 ${
          state.visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'
        } ${interactive ? '' : 'pointer-events-none'} ${state.type === 'success' ? 'border-l-[3px] border-l-good' : 'border-l-[3px] border-l-exp-red text-exp-red'}`}
      >
        <span className={`flex-1 min-w-[60%] ${state.type === 'success' ? 'text-text' : ''}`}>{state.message}</span>
        {/* Ausgeblendet bleiben die Knöpfe nicht per Tab erreichbar */}
        {state.visible && state.actions.map((a) => (
          <button
            key={a.label}
            onClick={() => { hide(); a.onClick(); }}
            className="shrink-0 text-[12px] font-semibold text-accent hover:underline whitespace-nowrap"
          >
            {a.label}
          </button>
        ))}
        {interactive && (
          <button onClick={hide} aria-label="Schließen" className="shrink-0 text-text-3 hover:text-text"><X size={14} /></button>
        )}
      </div>
    </ToastContext.Provider>
  );
}
