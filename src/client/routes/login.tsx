import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useState, useEffect } from 'react';
import { authClient, useSession } from '../lib/auth';
import { Fingerprint, KeyRound } from 'lucide-react';

export const Route = createFileRoute('/login')({
  component: LoginPage,
});

function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [allowSignup, setAllowSignup] = useState(false);
  const [mode, setMode] = useState<'signIn' | 'signUp'>('signIn');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [loadingAction, setLoadingAction] = useState<'password' | 'magic' | 'signup' | null>(null);
  const [passkeyLoading, setPasskeyLoading] = useState(false);
  const { data: session } = useSession();
  const navigate = useNavigate();

  useEffect(() => {
    fetch('/api/public/auth-config', { credentials: 'include' })
      .then(res => res.ok ? res.json() : { allowSignup: false })
      .then(data => setAllowSignup(data.allowSignup === true))
      .catch(() => setAllowSignup(false));
  }, []);

  // Redirect if already authenticated
  if (session) {
    navigate({ to: '/dashboard' });
    return null;
  }

  async function handlePasswordSignIn(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoadingAction('password');
    try {
      const { error: authError } = await authClient.signIn.email({
        email,
        password,
        callbackURL: '/dashboard',
      });
      if (authError) {
        setError(authError.message || 'Anmeldung fehlgeschlagen');
      } else {
        navigate({ to: '/dashboard' });
      }
    } catch {
      setError('Verbindung zum Server fehlgeschlagen');
    } finally {
      setLoadingAction(null);
    }
  }

  async function handlePasswordSignUp(e: React.FormEvent) {
    e.preventDefault();
    if (!allowSignup) return;
    setError('');
    setLoadingAction('signup');
    try {
      const { error: authError } = await authClient.signUp.email({
        name: email.split('@')[0] || email,
        email,
        password,
        callbackURL: '/dashboard',
      });
      if (authError) {
        setError(authError.message || 'Registrierung fehlgeschlagen');
      } else {
        navigate({ to: '/dashboard' });
      }
    } catch {
      setError('Verbindung zum Server fehlgeschlagen');
    } finally {
      setLoadingAction(null);
    }
  }

  async function handleMagicLink(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoadingAction('magic');
    try {
      const { error: authError } = await authClient.signIn.magicLink({
        email,
        callbackURL: '/dashboard',
      });
      if (authError) {
        setError(authError.message || 'Fehler beim Senden des Links');
      } else {
        setSent(true);
      }
    } catch {
      setError('Verbindung zum Server fehlgeschlagen');
    } finally {
      setLoadingAction(null);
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
        setError(authError.message || 'Passkey-Anmeldung fehlgeschlagen');
      }
    } catch {
      setError('Passkey-Anmeldung fehlgeschlagen');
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

        <div className="bg-surface border border-border rounded-xl p-6 shadow-sm">
          {sent ? (
            <div className="text-center py-4">
              <div className="text-2xl mb-3">&#9993;</div>
              <h2 className="text-base font-semibold text-text mb-2">Link gesendet!</h2>
              <p className="text-[13px] text-text-2 leading-relaxed">
                Prüfe deine E-Mail-Inbox für <span className="font-medium text-text">{email}</span> und klicke auf den Login-Link.
              </p>
              <button
                onClick={() => { setSent(false); setEmail(''); }}
                className="mt-4 text-[13px] text-accent hover:underline"
              >
                Andere E-Mail verwenden
              </button>
            </div>
          ) : (
            <>
              <h2 className="text-base font-semibold text-text mb-1">
                {mode === 'signUp' ? 'Konto erstellen' : 'Anmelden'}
              </h2>
              <p className="text-[13px] text-text-3 mb-5">
                {mode === 'signUp'
                  ? 'Erstelle ein lokales Konto mit E-Mail und Passwort.'
                  : 'Melde dich mit E-Mail und Passwort an.'}
              </p>
              <form onSubmit={mode === 'signUp' ? handlePasswordSignUp : handlePasswordSignIn}>
                <label className="block text-[12px] font-medium text-text-2 mb-1.5">
                  E-Mail-Adresse
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="name@beispiel.de"
                  autoComplete="username"
                  className="w-full px-3 py-2.5 bg-surface-2 border border-border rounded-lg text-[13px] text-text placeholder:text-text-3 focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent transition-all"
                  autoFocus
                />
                <label className="block text-[12px] font-medium text-text-2 mt-4 mb-1.5">
                  Passwort
                </label>
                <input
                  type="password"
                  required
                  minLength={12}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Mindestens 12 Zeichen"
                  autoComplete={mode === 'signUp' ? 'new-password' : 'current-password'}
                  className="w-full px-3 py-2.5 bg-surface-2 border border-border rounded-lg text-[13px] text-text placeholder:text-text-3 focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent transition-all"
                />
                {error && (
                  <p className="mt-2 text-[12px] text-red-400">{error}</p>
                )}
                <button
                  type="submit"
                  disabled={!!loadingAction || !email || !password}
                  className="w-full mt-4 flex items-center justify-center gap-2 px-4 py-2.5 bg-accent text-white text-[13px] font-medium rounded-lg hover:bg-accent/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <KeyRound size={16} />
                  {mode === 'signUp'
                    ? loadingAction === 'signup' ? 'Konto wird erstellt...' : 'Konto erstellen'
                    : loadingAction === 'password' ? 'Anmeldung läuft...' : 'Anmelden'}
                </button>
              </form>

              {allowSignup && (
                <button
                  type="button"
                  onClick={() => {
                    setMode(mode === 'signUp' ? 'signIn' : 'signUp');
                    setError('');
                  }}
                  className="w-full mt-3 text-[13px] text-accent hover:underline"
                >
                  {mode === 'signUp' ? 'Zur Anmeldung wechseln' : 'Neues Konto erstellen'}
                </button>
              )}

              <div className="relative my-5">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-border" />
                </div>
                <div className="relative flex justify-center text-[11px]">
                  <span className="bg-surface px-3 text-text-3">oder</span>
                </div>
              </div>

              <form onSubmit={handleMagicLink}>
                <button
                  type="submit"
                  disabled={!!loadingAction || !email}
                  className="w-full px-4 py-2.5 bg-surface-2 border border-border text-text text-[13px] font-medium rounded-lg hover:bg-surface-3 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {loadingAction === 'magic' ? 'Wird gesendet...' : 'Magic Link senden'}
                </button>
              </form>

              <button
                onClick={handlePasskeySignIn}
                disabled={passkeyLoading}
                className="w-full mt-3 flex items-center justify-center gap-2 px-4 py-2.5 bg-surface-2 border border-border text-text text-[13px] font-medium rounded-lg hover:bg-surface-3 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Fingerprint size={16} />
                {passkeyLoading ? 'Warte auf Passkey...' : 'Mit Passkey anmelden'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
