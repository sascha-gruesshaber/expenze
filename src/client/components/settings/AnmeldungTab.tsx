import { useCallback, useEffect, useState } from 'react';
import { Fingerprint, Plus } from 'lucide-react';
import { authClient, useSession, signOut } from '../../lib/auth';
import { fmtDate } from '../../lib/format';
import { Section } from '../ui/Card';
import { Button } from '../ui/Button';
import { ConfirmDeleteButton } from '../ui/Confirm';
import { Notice } from '../ui/Notice';
import { Loading } from '../ui/States';

interface PasskeyEntry {
  id: string;
  name: string | null;
  createdAt: string | Date;
  deviceType: string;
}

/** Übersetzt Fehler beim Anlegen eines Passkeys in eine Meldung, die die Ursache nennt. */
function passkeyErrorMessage(err: unknown): { text: string; relogin: boolean } {
  const e = (err ?? {}) as { code?: string; message?: string; name?: string };
  const code = e.code || '';
  const message = e.message || '';
  if (code === 'SESSION_NOT_FRESH' || /not fresh/i.test(message)) {
    return { text: 'Zum Anlegen eines Passkeys muss deine Anmeldung jünger als 24 Stunden sein. Bitte einmal ab- und wieder anmelden, dann erneut versuchen.', relogin: true };
  }
  if (e.name === 'NotAllowedError' || /cancel|NotAllowed|timed out|abgebrochen/i.test(code + message)) {
    return { text: 'Vorgang abgebrochen oder vom Gerät abgelehnt.', relogin: false };
  }
  if (e.name === 'InvalidStateError' || /already registered|InvalidState|PREVIOUSLY_REGISTERED/i.test(code + message)) {
    return { text: 'Dieses Gerät hat schon einen Passkey für expenze.', relogin: false };
  }
  if (e.name === 'SecurityError' || /RP ID|origin|SecurityError/i.test(code + message)) {
    return { text: `Die Adresse passt nicht zur Server-Einstellung (${window.location.origin}). BETTER_AUTH_URL muss genau diese Adresse sein, siehe README.`, relogin: false };
  }
  return { text: message ? `Passkey konnte nicht hinzugefügt werden: ${message}` : 'Passkey konnte nicht hinzugefügt werden', relogin: false };
}

const createdAt = (d: string | Date) => fmtDate(typeof d === 'string' ? d : d.toISOString());

export function AnmeldungTab() {
  const { data: session } = useSession();
  const [passkeys, setPasskeys] = useState<PasskeyEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [needsRelogin, setNeedsRelogin] = useState(false);
  const [success, setSuccess] = useState('');

  const loadPasskeys = useCallback(async () => {
    try {
      const { data } = await authClient.passkey.listUserPasskeys();
      setPasskeys((data as PasskeyEntry[]) || []);
    } catch {
      // Liste bleibt leer
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadPasskeys(); }, [loadPasskeys]);

  const showError = (err: unknown) => {
    const msg = passkeyErrorMessage(err);
    setError(msg.text);
    setNeedsRelogin(msg.relogin);
  };

  async function handleAddPasskey() {
    setError(''); setSuccess(''); setNeedsRelogin(false);
    if (!window.isSecureContext || !window.PublicKeyCredential) {
      setError('Passkeys gehen nur über HTTPS (oder localhost). Rufe expenze über deine HTTPS-Adresse auf.');
      return;
    }
    setAdding(true);
    try {
      // Ohne authenticatorAttachment: Gerät, Handy (QR-Code) oder Sicherheitsschlüssel
      const { error: addError } = await authClient.passkey.addPasskey();
      if (addError) showError(addError);
      else { setSuccess('Passkey hinzugefügt'); await loadPasskeys(); }
    } catch (err) {
      showError(err);
    } finally {
      setAdding(false);
    }
  }

  async function handleRelogin() {
    await signOut();
    window.location.href = '/login';
  }

  async function handleDeletePasskey(id: string) {
    setError(''); setSuccess('');
    try { await authClient.passkey.deletePasskey({ id }); setSuccess('Passkey gelöscht'); await loadPasskeys(); }
    catch { setError('Passkey konnte nicht gelöscht werden'); }
  }

  return (
    <div className="space-y-6">
      <Section title="Anmeldung">
        <div className="text-[13px] text-text-2">
          Angemeldet als <span className="text-text font-medium">{session?.user.email}</span>
        </div>
      </Section>

      <Section title="Passkeys">
        <p className="text-[13px] text-text-2 mb-4">Anmelden per Fingerabdruck, Gesicht oder Geräte-PIN.</p>

        {error && (
          <Notice tone="error" className="mb-3" action={needsRelogin && <Button size="sm" variant="secondary" onClick={handleRelogin}>Abmelden und neu anmelden</Button>}>
            {error}
          </Notice>
        )}
        {success && <Notice tone="success" className="mb-3">{success}</Notice>}

        {loading ? (
          <Loading inline label="Lade Passkeys…" className="py-4 text-[13px]" />
        ) : (
          <>
            {passkeys.length > 0 ? (
              <div className="space-y-2 mb-4">
                {passkeys.map(pk => (
                  <div key={pk.id} className="flex items-center justify-between gap-3 px-3 py-2.5 bg-surface-2 rounded-lg">
                    <div className="flex items-center gap-3">
                      <Fingerprint size={16} className="text-accent shrink-0" />
                      <div>
                        <div className="text-[13px] text-text font-medium">{pk.name || 'Passkey'}</div>
                        <div className="text-[11px] text-text-3">
                          {pk.deviceType === 'singleDevice' ? 'Nur dieses Gerät' : 'Synchronisiert'} · angelegt am {createdAt(pk.createdAt)}
                        </div>
                      </div>
                    </div>
                    <ConfirmDeleteButton
                      title="Passkey löschen"
                      message="Passkey löschen? Mit diesem Gerät kannst du dich danach nicht mehr anmelden."
                      onConfirm={() => handleDeletePasskey(pk.id)}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[12px] text-text-3 mb-4">Noch keine Passkeys.</p>
            )}
            <Button onClick={handleAddPasskey} busy={adding} icon={<Plus size={14} />}>
              {adding ? 'Warte auf Gerät…' : 'Passkey hinzufügen'}
            </Button>
          </>
        )}
      </Section>
    </div>
  );
}
