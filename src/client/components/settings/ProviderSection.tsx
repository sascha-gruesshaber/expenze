import { useState } from 'react';
import { Check, Eye, EyeOff, Key, Shield } from 'lucide-react';
import { useAiSettings, useDeleteAiKey, useSaveAiKey, useSaveAiSettings } from '../../api/hooks';
import type { AiProviderId } from '../../api/hooks';
import { useToast } from '../layout/Toast';
import { Button } from '../ui/Button';
import { Section } from '../ui/Card';
import { ConfirmButton } from '../ui/Confirm';
import { inputCls } from '../ui/Field';
import { Notice } from '../ui/Notice';

const PROVIDER_HINTS: Record<AiProviderId, string> = {
  openrouter: 'Viele Modelle über einen Key. expenze nutzt nur Anbieter mit Zero Data Retention: Sie speichern nichts und trainieren nicht mit deinen Daten.',
  anthropic: 'Claude-Modelle direkt bei Anthropic.',
  openai: 'GPT-Modelle direkt bei OpenAI.',
  custom: 'Eigener KI-Server mit OpenAI-kompatibler Schnittstelle, z. B. llama.cpp, Ollama, vLLM oder LM Studio.',
};

const monoInput = `${inputCls} font-mono`;

export function ProviderSection() {
  const { toast, toastError } = useToast();
  const { data } = useAiSettings();
  const saveSettings = useSaveAiSettings();
  const saveKey = useSaveAiKey();
  const deleteKey = useDeleteAiKey();
  const [keyInput, setKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [editingKey, setEditingKey] = useState(false);
  const [urlInput, setUrlInput] = useState<string | null>(null);

  if (!data) return null;
  const current = data.providers.find(p => p.id === data.provider)!;
  const instanceLabel = data.providers.find(p => p.id === data.instance.provider)?.label;
  const isInstanceProvider = data.provider === data.instance.provider;
  const isCustom = current.id === 'custom';
  const onErr = (err: Error) => toastError(err);

  function selectProvider(id: AiProviderId) {
    if (id === data!.provider && data!.userChoice) return;
    setEditingKey(false); setKeyInput(''); setUrlInput(null);
    saveSettings.mutate({ provider: id }, { onSuccess: () => toast(`KI-Anbieter: ${data!.providers.find(p => p.id === id)?.label}`), onError: onErr });
  }

  function saveApiKey() {
    const trimmed = keyInput.trim();
    if (!trimmed) return;
    saveKey.mutate({ provider: current.id, apiKey: trimmed }, {
      onSuccess: () => { toast('API-Key gespeichert'); setKeyInput(''); setEditingKey(false); },
      onError: onErr,
    });
  }

  function saveUrl() {
    const url = (urlInput ?? '').trim();
    saveSettings.mutate({ customBaseUrl: url }, {
      onSuccess: () => { toast(url ? 'Adresse gespeichert' : 'Adresse entfernt'); setUrlInput(null); },
      onError: onErr,
    });
  }

  return (
    <Section title="KI-Anbieter">
      <div className="space-y-5">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {data.providers.map(p => (
            <button
              key={p.id}
              onClick={() => selectProvider(p.id)}
              disabled={saveSettings.isPending}
              className={`px-3 py-2.5 rounded-lg border text-[13px] text-left transition-colors ${p.id === data.provider ? 'border-accent bg-accent/5 text-text font-medium' : 'border-border text-text-2 hover:bg-surface-2'}`}
            >
              <span className="flex items-center gap-1.5">
                {p.id === data.provider && <Check size={13} className="text-accent shrink-0" />}
                <span className="truncate">{p.label}</span>
              </span>
              {p.zdr && <span className="block text-[10px] text-text-3 mt-0.5">Zero Data Retention</span>}
            </button>
          ))}
        </div>

        <div className="space-y-2">
          <p className="text-[12px] text-text-2 leading-relaxed">{PROVIDER_HINTS[current.id]}</p>
          {!current.zdr && (
            <Notice tone="warn">
              {isCustom
                ? 'Deine Bankdaten gehen an diesen Server. Was dort gespeichert wird, liegt beim Betreiber.'
                : `Deine Bankdaten gehen direkt an ${current.label}. Was dort gespeichert wird, regelt dein Vertrag mit ${current.label}.`}
            </Notice>
          )}
          {!data.userChoice && <p className="text-[11px] text-text-3">Vorgabe dieser Installation: {instanceLabel}.</p>}
        </div>

        {isCustom && (
          <div>
            <div className="text-[12px] text-text font-medium mb-1.5">Server-Adresse</div>
            {data.instance.allowCustomUrl ? (
              <div className="flex gap-2">
                <input
                  type="url"
                  value={urlInput ?? data.customBaseUrl}
                  onChange={(e) => setUrlInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') saveUrl(); }}
                  placeholder={data.instance.baseUrl ?? 'http://192.168.1.20:8080/v1'}
                  className={monoInput}
                />
                {urlInput !== null && urlInput !== data.customBaseUrl && (
                  <Button onClick={saveUrl} busy={saveSettings.isPending}>Speichern</Button>
                )}
              </div>
            ) : (
              <div className="text-[13px] font-mono text-text-2">{data.instance.baseUrl ?? '–'}</div>
            )}
            <p className="text-[11px] text-text-3 mt-1">
              {data.instance.baseUrl && isInstanceProvider
                ? <>Leer lassen für den Server dieser Installation ({data.instance.baseUrl}).</>
                : <>Basis-Adresse der OpenAI-kompatiblen API, meist mit <span className="font-mono">/v1</span> am Ende.</>}
            </p>
          </div>
        )}

        <div>
          <div className="text-[12px] text-text font-medium mb-1.5">
            API-Key{isCustom ? ' (optional)' : ''}
            {current.keyUrl && (
              <> · <a href={current.keyUrl} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline font-normal">API-Key erstellen</a></>
            )}
          </div>
          {current.hasOwnKey && !editingKey ? (
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-2 flex-1 min-w-0 px-3 py-2 bg-surface-2 rounded-lg">
                <Key size={14} className="text-accent shrink-0" />
                <span className="text-[13px] text-text font-mono truncate">{current.maskedKey}</span>
              </div>
              <Button variant="secondary" onClick={() => setEditingKey(true)}>Ändern</Button>
              <ConfirmButton
                message={`API-Key für ${current.label} entfernen? Die KI-Funktionen gehen danach erst wieder mit einem neuen Key.`}
                confirmLabel="Entfernen"
                onConfirm={() => deleteKey.mutateAsync(current.id).then(() => toast('API-Key entfernt'), (err) => { toastError(err); throw err; })}
                className="px-3.5 py-2 text-[13px] font-medium rounded-lg text-exp-red hover:bg-exp-red/8 transition-colors cursor-pointer"
              >
                Entfernen
              </ConfirmButton>
            </div>
          ) : (
            <div className="space-y-2">
              {data.usingInstanceKey && !editingKey && (
                <p className="text-[12px] text-text-2 flex items-center gap-1.5"><Shield size={13} className="text-accent" /> Diese Installation stellt den Zugang bereit. Ein eigener Key ist nicht nötig.</p>
              )}
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={keyInput}
                    onChange={(e) => setKeyInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') saveApiKey(); }}
                    placeholder={current.keyPlaceholder}
                    className={`${monoInput} pr-9`}
                    autoFocus={editingKey}
                    autoComplete="off"
                  />
                  <button type="button" onClick={() => setShowKey(!showKey)} className="absolute right-2 top-1/2 -translate-y-1/2 text-text-3 hover:text-text transition-colors" aria-label={showKey ? 'Verbergen' : 'Anzeigen'} title={showKey ? 'Verbergen' : 'Anzeigen'}>
                    {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
                <Button onClick={saveApiKey} disabled={!keyInput.trim()} busy={saveKey.isPending}>Speichern</Button>
                {editingKey && <Button variant="secondary" onClick={() => { setEditingKey(false); setKeyInput(''); }}>Abbrechen</Button>}
              </div>
            </div>
          )}
        </div>

        {current.thinkingToggle && (
          <label className="flex items-start justify-between gap-4 cursor-pointer">
            <span>
              <span className="block text-[13px] text-text font-medium">Denken ausschalten</span>
              <span className="block text-[12px] text-text-3 leading-relaxed">
                Modelle mit Denkphase (z. B. Qwen, DeepSeek, Claude) antworten ohne sie deutlich schneller, bei schwierigen Aufgaben aber oft schlechter.
                {isCustom && ' Geht als chat_template_kwargs an den Server (llama.cpp, vLLM).'}
                {current.id === 'anthropic' && ' Bei Claude heißt das: geringster Denkaufwand.'}
              </span>
            </span>
            <input
              type="checkbox"
              checked={data.disableThinking}
              onChange={(e) => saveSettings.mutate({ disableThinking: e.target.checked }, { onError: onErr })}
              className="mt-1 w-4 h-4 accent-[var(--color-accent)] shrink-0"
            />
          </label>
        )}

        {!data.configured && (
          <Notice tone="warn">
            {isCustom ? 'Ohne Server-Adresse gehen die KI-Funktionen nicht.' : `Ohne API-Key für ${current.label} gehen die KI-Funktionen nicht.`}
          </Notice>
        )}
      </div>
    </Section>
  );
}
