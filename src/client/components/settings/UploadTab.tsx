import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Check, Copy, Download, KeyRound, Terminal, Zap } from 'lucide-react';
import {
  useUploadTokens, useCreateUploadToken, useDeleteUploadToken, useImportAutoApprove, useSetImportAutoApprove,
  type CreatedUploadToken, type UploadScriptKind,
} from '../../api/hooks';
import { fmtDate, fmtDateTime } from '../../lib/format';
import { useToast } from '../layout/Toast';
import { Section } from '../ui/Card';
import { Button } from '../ui/Button';
import { ConfirmDeleteButton } from '../ui/Confirm';
import { Field, FieldInput, FieldSelect } from '../ui/Field';
import { Notice } from '../ui/Notice';
import { Loading } from '../ui/States';

const codeCls = 'font-mono text-[12px] text-text bg-surface-2 border border-border rounded-md px-1.5 py-0.5 break-all';

const KINDS: { value: UploadScriptKind; label: string }[] = [
  { value: 'bash', label: 'Linux, macOS, NAS (Bash)' },
  { value: 'powershell', label: 'Windows (PowerShell)' },
];

const KIND_INFO: Record<UploadScriptKind, { folder: string; needs: string }> = {
  bash: { folder: '~/Kontoauszuege', needs: ' Es braucht bash und curl; beides ist auf Linux, macOS und den meisten NAS schon da.' },
  powershell: { folder: '~\\Kontoauszuege', needs: ' Es läuft mit der PowerShell, die bei Windows dabei ist.' },
};

/** Vorauswahl nach dem Gerät, an dem du gerade sitzt; läuft das Skript woanders, stellst du es um */
const defaultKind = (): UploadScriptKind => (/Windows/i.test(navigator.userAgent) ? 'powershell' : 'bash');

/** Text als Datei speichern (das Skript gibt es nur einmal, direkt nach dem Anlegen). */
function saveTextFile(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  // Im Dokument und mit späterem Freigeben: Manche Browser brechen den Download sonst ab
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  // Ohne HTTPS gibt es keine Zwischenablage: Dann bleibt das Markieren von Hand
  if (!navigator.clipboard) return null;
  return (
    <Button
      size="sm"
      variant="secondary"
      icon={copied ? <Check size={12} /> : <Copy size={12} />}
      onClick={() => navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }, () => {})}
    >
      {copied ? 'Kopiert' : 'Kopieren'}
    </Button>
  );
}

function CreatedPanel({ created, onClose }: { created: CreatedUploadToken; onClose: () => void }) {
  return (
    <div className="mt-4 border border-accent/30 bg-accent/5 rounded-xl p-4 space-y-3">
      <div className="text-[13px] font-medium text-text">Skript für „{created.token.name}“ ist fertig</div>
      <p className="text-[12px] text-text-2 leading-relaxed">
        Lade es jetzt herunter: Das Token steht im Skript und wird hier nicht noch einmal angezeigt.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button icon={<Download size={14} />} onClick={() => saveTextFile(created.script_name, created.script)}>
          {created.script_name} herunterladen
        </Button>
        <Button variant="ghost" onClick={onClose}>Fertig</Button>
      </div>
      {created.kind === 'powershell' ? (
        <ol className="text-[12px] text-text-2 leading-relaxed list-decimal pl-5 space-y-1.5">
          <li>Leg das Skript auf den Rechner mit dem Ordner, z. B. nach <code className={codeCls}>C:\Skripte</code>.</li>
          <li>
            Starte es einmal von Hand, in der PowerShell in diesem Ordner:{' '}
            <code className={codeCls}>powershell -ExecutionPolicy Bypass -File .\{created.script_name}</code>
          </li>
          <li>
            Lass es regelmäßig laufen, z. B. montags um 7 Uhr. Dafür einmal in der Eingabeaufforderung:{' '}
            <code className={codeCls}>
              schtasks /Create /SC WEEKLY /D MON /ST 07:00 /TN "expenze Upload" /TR "powershell -NoProfile -ExecutionPolicy Bypass -File C:\Skripte\{created.script_name}"
            </code>{' '}
            Ist der Rechner dann aus, fällt der Lauf aus; der nächste holt alles nach.
          </li>
        </ol>
      ) : (
        <ol className="text-[12px] text-text-2 leading-relaxed list-decimal pl-5 space-y-1.5">
          <li>Leg das Skript auf das Gerät mit dem Ordner und mach es ausführbar: <code className={codeCls}>chmod 700 {created.script_name}</code></li>
          <li>Starte es einmal von Hand: <code className={codeCls}>./{created.script_name}</code></li>
          <li>
            Lass es regelmäßig laufen, z. B. montags um 7 Uhr per <code className={codeCls}>crontab -e</code>:{' '}
            <code className={codeCls}>0 7 * * 1 /pfad/zu/{created.script_name}</code>.
            Auf einer Synology: Systemsteuerung › Aufgabenplaner › Geplante Aufgabe › Benutzerdefiniertes Skript.
          </li>
        </ol>
      )}
      <div className="flex flex-wrap items-center gap-2 text-[12px] text-text-3">
        <span>Token:</span>
        <code className={codeCls}>{created.secret}</code>
        <CopyButton text={created.secret} />
      </div>
    </div>
  );
}

export function UploadTab() {
  const { data, isLoading, error } = useUploadTokens();
  const create = useCreateUploadToken();
  const remove = useDeleteUploadToken();
  const { data: auto } = useImportAutoApprove();
  const setAuto = useSetImportAutoApprove();
  const { toast, toastError } = useToast();
  const [name, setName] = useState('');
  const [folder, setFolder] = useState('');
  const [kind, setKind] = useState<UploadScriptKind>(defaultKind);
  const [created, setCreated] = useState<CreatedUploadToken | null>(null);
  const tokens = data?.tokens ?? [];
  const origin = window.location.origin;
  const local = /^(localhost|127\.|\[::1\])/.test(window.location.hostname);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    create.mutate({ name: name.trim(), folder: folder.trim(), kind }, {
      onSuccess: (res) => { setCreated(res); setName(''); setFolder(''); },
      onError: (err) => toastError(err),
    });
  };

  return (
    <div className="space-y-6">
      <Section title="Automatischer Upload">
        <p className="text-[13px] text-text-2 leading-relaxed mb-4 max-w-2xl">
          Ein kleines Skript gleicht einen Ordner mit expenze ab und lädt neue Kontoauszüge hoch, z. B. einmal pro Woche auf deinem Rechner
          oder NAS. Du legst die Auszüge nur noch in den Ordner. Was expenze schon kennt, überspringt das Skript; die Dateien bleiben, wo sie sind.
        </p>

        <form onSubmit={submit} className="space-y-3 max-w-3xl">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
            <Field label="Name" hint="Woran du das Token erkennst.">
              <FieldInput value={name} onChange={setName} placeholder="z. B. NAS" maxLength={40} required />
            </Field>
            <Field label="Das Skript läuft auf" hint="Das Gerät, auf dem der Ordner liegt.">
              <FieldSelect value={kind} onChange={(v) => setKind(v as UploadScriptKind)} options={KINDS} />
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-3 items-start">
            <Field label="Ordner" hint="Pfad auf diesem Gerät. Unterordner zählen mit.">
              <FieldInput value={folder} onChange={setFolder} placeholder={KIND_INFO[kind].folder} maxLength={300} />
            </Field>
            <Button type="submit" busy={create.isPending} disabled={!name.trim()} icon={<Terminal size={14} />} className="sm:mt-[23px]">
              Skript erzeugen
            </Button>
          </div>
        </form>

        <Notice tone={local ? 'warn' : 'info'} className="mt-4 max-w-3xl">
          Das Skript erreicht expenze unter <code className={codeCls}>{origin}</code>.
          {local
            ? ' Diese Adresse gilt nur auf diesem Gerät. Läuft das Skript woanders, öffne expenze über seine Adresse im Netz und erzeuge das Skript dort.'
            : KIND_INFO[kind].needs}
        </Notice>

        {created && <CreatedPanel created={created} onClose={() => setCreated(null)} />}
      </Section>

      <Section title="Upload-Token">
        <p className="text-[13px] text-text-2 mb-4 max-w-2xl">
          Ein Token kann nur Dateien einreichen. Buchungen, Konten und das Archiv lesen kann es nicht.
        </p>
        {isLoading ? (
          <Loading inline label="Lade Token…" className="py-4 text-[13px]" />
        ) : error ? (
          <Notice tone="error">Die Upload-Token ließen sich nicht laden: {error.message}</Notice>
        ) : tokens.length === 0 ? (
          <p className="text-[12px] text-text-3">Noch kein Upload-Token.</p>
        ) : (
          <div className="space-y-2">
            {tokens.map(t => (
              <div key={t.id} className="flex items-center justify-between gap-3 px-3 py-2.5 bg-surface-2 rounded-lg">
                <div className="flex items-center gap-3 min-w-0">
                  <KeyRound size={16} className="text-accent shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[13px] text-text font-medium truncate">{t.name} <span className="font-mono text-[11px] text-text-3 font-normal">{t.prefix}…</span></div>
                    <div className="text-[11px] text-text-3">
                      angelegt am {fmtDate(t.created_at)} · {t.last_used_at ? `zuletzt benutzt ${fmtDateTime(t.last_used_at)}` : 'noch nicht benutzt'}
                      {t.uploads > 0 && ` · ${t.uploads === 1 ? '1 Datei' : `${t.uploads} Dateien`} hochgeladen`}
                    </div>
                  </div>
                </div>
                <ConfirmDeleteButton
                  title="Token widerrufen"
                  confirmLabel="Widerrufen"
                  message={`Token „${t.name}“ widerrufen? Das Skript damit kann danach nichts mehr hochladen.`}
                  onConfirm={() => remove.mutateAsync(t.id).then(() => toast('Token widerrufen'), (err) => { toastError(err); throw err; })}
                />
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title="Nach dem Upload">
        <p className="text-[13px] text-text-2 leading-relaxed mb-3 max-w-2xl">
          Hochgeladene Auszüge erscheinen im <Link to="/import" className="text-accent hover:underline">Import</Link> und warten dort auf deine
          Bestätigung. Dateien in bekanntem Format, die ohne KI gelesen werden, kann expenze direkt übernehmen.
        </p>
        <p className="text-[13px] text-text-2 leading-relaxed mb-3 max-w-2xl">
          Der erste Lauf lädt alles hoch, was im Ordner liegt; schon vorhandene Buchungen erkennt expenze als Dubletten. Jede Datei kommt
          nur einmal: Was du verwirfst oder rückgängig machst, schickt das Skript nicht noch einmal. Lade es dann von Hand im Import hoch.
        </p>
        <button
          onClick={() => setAuto.mutate(!auto?.enabled)}
          disabled={!auto || setAuto.isPending}
          className={`flex items-center gap-1.5 text-[12px] font-medium px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
            auto?.enabled ? 'bg-accent/10 text-accent' : 'text-text-2 bg-surface-2 hover:text-text'
          }`}
        >
          <Zap size={12} />
          Automatisch übernehmen: {auto?.enabled ? 'an' : 'aus'}
        </button>
      </Section>
    </div>
  );
}
