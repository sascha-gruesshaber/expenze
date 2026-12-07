import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

const VARIANTS = {
  primary: 'bg-accent text-on-accent hover:bg-accent-2',
  secondary: 'border border-border-2 text-text-2 hover:text-text hover:bg-surface-2',
  ghost: 'text-text-2 hover:text-text hover:bg-surface-2',
  danger: 'bg-danger text-white hover:bg-danger/90',
};
const SIZES = { sm: 'px-2.5 py-1 text-[12px] gap-1.5', md: 'px-3.5 py-2 text-[13px] gap-2' };

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof VARIANTS;
  size?: keyof typeof SIZES;
  /** Zeigt einen Spinner statt des Icons und sperrt den Knopf */
  busy?: boolean;
  icon?: ReactNode;
  /**
   * Beschriftung unter `sm`, damit mehrere Knöpfe in eine Zeile passen; leer = nur das Icon (dann `icon` setzen).
   * Screenreader lesen weiter die volle Beschriftung.
   */
  short?: string;
};

export function Button({ variant = 'primary', size = 'md', busy, icon, short, className = '', disabled, children, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || busy}
      className={`inline-flex items-center justify-center rounded-lg font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
      {...rest}
    >
      {busy ? <Loader2 size={size === 'sm' ? 12 : 14} className="animate-spin" /> : icon}
      {short === undefined ? children : (
        <>
          <span className="max-sm:sr-only">{children}</span>
          {short && <span className="sm:hidden" aria-hidden="true">{short}</span>}
        </>
      )}
    </button>
  );
}

const TONES = {
  neutral: 'text-text-3 hover:text-text hover:bg-surface-2',
  accent: 'text-text-3 hover:text-accent hover:bg-accent/8',
  warn: 'text-text-3 hover:text-exp-amber hover:bg-exp-amber/8',
  danger: 'text-text-3 hover:text-exp-red hover:bg-exp-red/8',
};

/** Quadratischer Icon-Knopf; `title` ist Pflicht, weil er die einzige Beschriftung ist. */
export function IconButton({ tone = 'neutral', title, className = '', children, type = 'button', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: keyof typeof TONES;
  title: string;
}) {
  return (
    <button
      type={type}
      title={title}
      aria-label={title}
      className={`p-1.5 rounded-lg transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${TONES[tone]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
