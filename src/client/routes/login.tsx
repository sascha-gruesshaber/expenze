import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useState, useEffect } from 'react';
import { authClient, useSession } from '../lib/auth';
import { Fingerprint, Mail } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { inputCls } from '../components/ui/Field';
import { PaceChart } from '../components/dashboard/PaceChart';
import { leadSentence } from '../components/dashboard/leadSentence';

export const Route = createFileRoute('/login')({
  component: LoginPage,
});

/**
 * Erfundener Monat für die Anmeldeseite: Wer expenze zum ersten Mal sieht, bekommt die Übersicht gezeigt
 * statt beschrieben. Am 1. geht die Miete ab, danach der Alltag; üblich ist etwas mehr.
 */
const EXAMPLE_DAILY = [980, 0, 42, 18, 0, 64, 12, 0, 35, 89, 0, 22, 51, 0, 14, 76, 0, 37];
const EXAMPLE_TYPICAL_DAILY = [1010, 8, 31, 44, 12, 58, 37, 9, 41, 66, 18, 29, 73, 11, 36, 52, 24, 61, 15, 47, 33, 68, 19, 42, 56, 13, 38, 71, 22, 45, 30];
const cumulate = (daily: number[]) => daily.reduce<number[]>((acc, v) => [...acc, (acc[acc.length - 1] ?? 0) + v], []);
const EXAMPLE_INCOME = 3200;
const EXAMPLE = (() => {
  const current = cumulate(EXAMPLE_DAILY);
  const typical = cumulate(EXAMPLE_TYPICAL_DAILY);
  const elapsed = current.length;
  const spent = current[elapsed - 1];
  return {
    month: '2026-03',
    is_current: true,
    progress: elapsed / typical.length,
    expenses: spent,
    // Hochrechnung: Stand von heute plus der übliche Rest des Monats
    pace: { days: typical.length, elapsed, current, typical, months: 6, projected: spent + typical[typical.length - 1] - typical[elapsed - 1] },
  };
})();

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
    <div className="min-h-dvh bg-bg grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(400px,480px)]">
      {/* Am Handy steht die Anmeldung oben, das Beispiel darunter */}
      <aside className="max-lg:order-2 bg-sunk px-5 py-10 md:px-14 lg:py-14 flex flex-col justify-center" aria-label="Beispiel">
        <div className="w-full max-w-[640px] mx-auto">
          <p className="text-[12.5px] text-text-3 mb-3">Ein Beispiel mit erfundenen Zahlen</p>
          <p className="font-heading font-semibold text-[24px] sm:text-[28px] xl:text-[34px] leading-[1.18] text-text text-balance mb-8">{leadSentence(EXAMPLE)}</p>
          <PaceChart pace={EXAMPLE.pace} income={EXAMPLE_INCOME} month={EXAMPLE.month} />
          <p className="text-[14px] text-text-2 mt-7 max-w-[52ch]">
            expenze liest deine Kontoauszüge und zeigt dir, wohin dein Geld geht, was fest abgeht und was auffällt. Die Daten bleiben auf deinem eigenen Server.
          </p>
        </div>
      </aside>

      <main className="flex flex-col justify-center px-5 py-10 md:px-12">
        <div className="w-full max-w-[360px] mx-auto">
          <div className="font-heading font-bold text-[26px] text-text mb-10">expenze</div>
          {sent ? (
            <div>
              <Mail size={26} strokeWidth={1.75} className="mb-4 text-text" />
              <h1 className="font-heading font-semibold text-[22px] text-text mb-2">Link ist unterwegs</h1>
              <p className="text-[14px] text-text-2 leading-relaxed">
                Schau in dein Postfach (<span className="font-medium text-text">{email}</span>) und klick auf den Anmeldelink.
              </p>
              <button
                onClick={() => { setSent(false); setEmail(''); }}
                className="mt-5 text-[13px] text-text-2 hover:text-text underline underline-offset-2 decoration-border-2 cursor-pointer"
              >
                Andere Adresse verwenden
              </button>
            </div>
          ) : (
            <>
              <h1 className="font-heading font-semibold text-[22px] text-text mb-1">Anmelden</h1>
              <p className="text-[14px] text-text-2 mb-6">Wir schicken dir einen Anmeldelink.</p>
              <form onSubmit={handleSubmit}>
                <label htmlFor="login-email" className="block text-[12.5px] font-medium text-text-2 mb-1.5">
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
                  className={`${inputCls} h-11 text-[14px]`}
                  autoFocus
                />
                {error && (
                  <p role="alert" className="mt-2 text-[12.5px] text-exp-red">{error}</p>
                )}
                <Button type="submit" busy={loading} disabled={!email} className="w-full mt-4 h-11">
                  {loading ? 'Sende…' : 'Anmeldelink senden'}
                </Button>
              </form>

              <div className="flex items-center gap-3 my-5 text-[12px] text-text-3">
                <div className="flex-1 border-t border-border" />oder<div className="flex-1 border-t border-border" />
              </div>

              <Button variant="secondary" onClick={handlePasskeySignIn} busy={passkeyLoading} icon={<Fingerprint size={16} />} className="w-full h-11">
                {passkeyLoading ? 'Warte auf Passkey…' : 'Mit Passkey anmelden'}
              </Button>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
