import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useState, useEffect } from 'react';
import { authClient, useSession } from '../lib/auth';
import { Fingerprint, Mail } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { inputCls } from '../components/ui/Field';

export const Route = createFileRoute('/login')({
  component: LoginPage,
});

function LoginPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [passkeyLoading, setPasskeyLoading] = useState(false);
  const { data: session } = useSession();
  const navigate = useNavigate();

  // Schon angemeldet: weiterleiten (nicht während des Renderns)
  useEffect(() => { if (session) navigate({ to: '/dashboard' }); }, [session, navigate]);
  if (session) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const { error: authError } = await authClient.signIn.magicLink({
        email,
        callbackURL: '/dashboard',
      });
      if (authError) {
        setError(authError.message || 'Link konnte nicht gesendet werden');
      } else {
        setSent(true);
      }
    } catch {
      setError('Keine Verbindung zum Server');
    } finally {
      setLoading(false);
    }
  }

  async function handlePasskeySignIn() {
    setError('');
    setPasskeyLoading(true);
    try {
      const { error: authError } = await authClient.signIn.passkey({
        fetchOptions: {
          onSuccess() {
            navigate({ to: '/dashboard' });
          },
        },
      });
      if (authError) {
        setError(authError.message || 'Anmeldung mit Passkey hat nicht geklappt');
      }
    } catch {
      setError('Anmeldung mit Passkey hat nicht geklappt');
    } finally {
      setPasskeyLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-bg flex items-center justify-center p-4">
      <div className="w-full max-w-[380px]">
        <div className="text-center mb-8">
          <h1 className="font-heading font-extrabold text-3xl tracking-tight text-text">
            expen<span className="text-accent">z</span>e
          </h1>
          <p className="text-sm text-text-3 mt-1">Deine Finanzen im Blick</p>
        </div>

        <div className="bg-surface border border-border rounded-xl p-6 shadow-xs">
          {sent ? (
            <div className="text-center py-4">
              <Mail size={28} className="mx-auto mb-3 text-accent" />
              <h2 className="text-base font-semibold text-text mb-2">Link ist unterwegs</h2>
              <p className="text-[13px] text-text-2 leading-relaxed">
                Schau in dein Postfach (<span className="font-medium text-text">{email}</span>) und klick auf den Anmeldelink.
              </p>
              <button
                onClick={() => { setSent(false); setEmail(''); }}
                className="mt-4 text-[13px] text-accent hover:underline"
              >
                Andere Adresse verwenden
              </button>
            </div>
          ) : (
            <>
              <h2 className="text-base font-semibold text-text mb-1">Anmelden</h2>
              <p className="text-[13px] text-text-3 mb-5">
                Wir schicken dir einen Anmeldelink.
              </p>
              <form onSubmit={handleSubmit}>
                <label htmlFor="login-email" className="block text-[12px] font-medium text-text-2 mb-1.5">
                  E-Mail-Adresse
                </label>
                <input
                  id="login-email"
                  type="email"
                  required
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="name@beispiel.de"
                  autoComplete="username webauthn"
                  className={inputCls}
                  autoFocus
                />
                {error && (
                  <p role="alert" className="mt-2 text-[12px] text-exp-red">{error}</p>
                )}
                <Button type="submit" busy={loading} disabled={!email} className="w-full mt-4">
                  {loading ? 'Sende…' : 'Anmeldelink senden'}
                </Button>
              </form>

              <div className="relative my-5">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-border" />
                </div>
                <div className="relative flex justify-center text-[11px]">
                  <span className="bg-surface px-3 text-text-3">oder</span>
                </div>
              </div>

              <Button variant="secondary" onClick={handlePasskeySignIn} busy={passkeyLoading} icon={<Fingerprint size={16} />} className="w-full">
                {passkeyLoading ? 'Warte auf Passkey…' : 'Mit Passkey anmelden'}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
