/** Knopf, der ein Filter-Menü öffnet; hervorgehoben, wenn ein Filter gesetzt ist. */
export function pickerButtonCls(active: boolean) {
  return `group flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium transition-all duration-200 cursor-pointer select-none border ${
    active ? 'bg-accent/8 border-accent/20 text-accent hover:bg-accent/12' : 'bg-surface-2 border-border text-text-2 hover:text-text hover:border-border-2 hover:bg-surface'
  }`;
}

export const pickerMenuCls = 'absolute right-0 top-[calc(100%+6px)] z-50 bg-surface border border-border rounded-2xl shadow-lg overflow-hidden animate-dropdown';
