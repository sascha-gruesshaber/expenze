import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';

/** Klassen für Eingabefelder, auch für Sonderfälle ohne FieldInput */
export const inputCls = 'w-full px-3 py-2 rounded-lg bg-surface-2 border border-border text-[13px] text-text outline-hidden focus:border-accent transition-colors disabled:opacity-50';

export function FieldLabel({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  return <label htmlFor={htmlFor} className="block text-[11px] font-semibold text-text-3 uppercase tracking-wide mb-1.5">{children}</label>;
}

export function FieldHint({ children }: { children: ReactNode }) {
  return <div className="text-[11px] text-text-3 mt-1.5 leading-snug">{children}</div>;
}

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & { value: string; onChange: (v: string) => void };

export function FieldInput({ value, onChange, className = '', type = 'text', ...rest }: InputProps) {
  return <input type={type} value={value} onChange={(e) => onChange(e.target.value)} className={`${inputCls} ${className}`} {...rest} />;
}

export function FieldTextarea({ value, onChange, className = '', ...rest }: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'value'> & { value: string; onChange: (v: string) => void }) {
  return <textarea value={value} onChange={(e) => onChange(e.target.value)} className={`${inputCls} resize-y ${className}`} {...rest} />;
}

export function FieldSelect({ value, onChange, options, className = '', ...rest }: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value'> & {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inputCls} cursor-pointer ${className}`} {...rest}>
      {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

/** Label, Eingabe und Hinweis untereinander */
export function Field({ label, hint, children, className = '' }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <FieldLabel>{label}</FieldLabel>
      {children}
      {hint && <FieldHint>{hint}</FieldHint>}
    </div>
  );
}

/** Kommagetrennte Eingabe ↔ Liste */
export const splitList = (s: string) => s.split(/[,;\n]/).map(x => x.trim()).filter(Boolean);
