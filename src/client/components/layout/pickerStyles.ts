/** Knopf, der ein Filter-Menü öffnet; hervorgehoben, wenn ein Filter gesetzt ist. */
export function pickerButtonCls(active: boolean) {
  return `group flex items-center gap-1.5 px-3 h-8 rounded-full text-[12.5px] font-medium transition-colors cursor-pointer select-none border ${
    active ? 'bg-surface border-border-2 text-text' : 'border-border-2 text-text-2 hover:text-text hover:bg-surface'
  }`;
}

export const pickerMenuCls = 'absolute right-0 top-[calc(100%+6px)] z-50 bg-surface border border-border rounded-2xl shadow-lg overflow-hidden animate-dropdown';
