import { Bot, AlertTriangle } from 'lucide-react';
import { useLocalAiStatus } from '../../api/hooks';

export function AiModelSwitcher() {
  const { data } = useLocalAiStatus();

  if (!data) return null;

  return (
    <div
      className={`flex items-center gap-2 w-full px-3 py-2 rounded-lg text-[12px] ${
        data.configured
          ? 'text-text-3 bg-surface-2/40'
          : 'text-exp-amber bg-exp-amber/10'
      }`}
      title="Lokale KI wird serverseitig konfiguriert"
    >
      {data.configured ? <Bot size={15} strokeWidth={1.5} className="shrink-0" /> : <AlertTriangle size={15} className="shrink-0" />}
      <span className="truncate flex-1 text-left">
        {data.configured ? data.model || 'Lokale KI' : 'Lokale KI fehlt'}
      </span>
    </div>
  );
}
