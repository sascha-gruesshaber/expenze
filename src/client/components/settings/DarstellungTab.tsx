import { Monitor, Moon, Sun } from 'lucide-react';
import { setThemePref, useTheme, type ThemePref } from '../../lib/theme';
import { Section } from '../ui/Card';

const CHOICES: { id: ThemePref; label: string; hint: string; icon: typeof Sun }[] = [
  { id: 'system', label: 'Wie das Gerät', hint: 'Folgt der Einstellung deines Geräts', icon: Monitor },
  { id: 'light', label: 'Papier', hint: 'Immer hell', icon: Sun },
  { id: 'dark', label: 'Tinte', hint: 'Immer dunkel', icon: Moon },
];

/** Hell, dunkel oder wie das Gerät. Die Wahl gilt für diesen Browser. */
export function DarstellungTab() {
  const { pref } = useTheme();
  return (
    <div className="max-w-xl">
      <Section title="Farben">
        <div role="radiogroup" aria-label="Farben" className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {CHOICES.map(({ id, label, hint, icon: Icon }) => {
            const active = pref === id;
            return (
              <button
                key={id}
                role="radio"
                aria-checked={active}
                onClick={() => setThemePref(id)}
                className={`flex sm:flex-col items-center sm:items-start gap-3 sm:gap-2 p-3.5 rounded-xl border text-left cursor-pointer transition-colors ${
                  active ? 'border-accent bg-surface-2' : 'border-border hover:border-border-2'
                }`}
              >
                <Icon size={18} strokeWidth={1.75} className={active ? 'text-text' : 'text-text-3'} />
                <span>
                  <span className="block text-[14px] font-medium text-text">{label}</span>
                  <span className="block text-[12.5px] text-text-3">{hint}</span>
                </span>
              </button>
            );
          })}
        </div>
        <p className="text-[12.5px] text-text-3 mt-3">Die Wahl gilt für diesen Browser.</p>
      </Section>
    </div>
  );
}
