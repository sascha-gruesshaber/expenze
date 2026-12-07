import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { User, Brain, FileCode2, FolderSync, Palette, Trash2 } from 'lucide-react';
import { AnmeldungTab } from '../components/settings/AnmeldungTab';
import { AiTab } from '../components/settings/AiTab';
import { TemplatesTab } from '../components/settings/TemplatesTab';
import { UploadTab } from '../components/settings/UploadTab';
import { DarstellungTab } from '../components/settings/DarstellungTab';
import { DeleteTab } from '../components/settings/DeleteTab';

const TABS = [
  { id: 'account', label: 'Anmeldung', icon: User },
  { id: 'ai', label: 'KI', icon: Brain },
  { id: 'templates', label: 'Vorlagen', icon: FileCode2 },
  { id: 'upload', label: 'Auto-Upload', icon: FolderSync },
  { id: 'look', label: 'Darstellung', icon: Palette },
  { id: 'danger', label: 'Löschen', icon: Trash2 },
] as const;

type TabId = (typeof TABS)[number]['id'];

export const Route = createFileRoute('/settings')({
  validateSearch: (search: Record<string, unknown>): { tab?: string } => (typeof search.tab === 'string' ? { tab: search.tab } : {}),
  component: SettingsPage,
});

function SettingsPage() {
  const { tab } = Route.useSearch();
  const navigate = useNavigate();
  const activeTab: TabId = TABS.find(t => t.id === tab)?.id ?? 'account';

  const switchTab = (id: TabId) => navigate({ to: '/settings', search: id === 'account' ? {} : { tab: id }, replace: true });

  return (
    <div>
      {/* Am Handy trägt nur der aktive Reiter seinen Namen, die anderen ihr Symbol: So passen alle in eine Zeile */}
      <div className="flex gap-1 mb-8 p-1 bg-surface-2 rounded-xl w-fit max-w-full max-sm:w-full overflow-x-auto">
        {TABS.map(t => {
          const Icon = t.icon;
          const isActive = activeTab === t.id;
          const danger = t.id === 'danger';
          return (
            <button
              key={t.id}
              onClick={() => switchTab(t.id)}
              title={t.label}
              aria-current={isActive ? 'page' : undefined}
              className={`flex items-center justify-center gap-2 py-2 sm:px-4 rounded-lg text-[13px] font-medium whitespace-nowrap transition-all cursor-pointer ${isActive ? 'px-3 max-sm:flex-1' : 'px-2'} ${
                isActive ? 'bg-surface text-text shadow-xs' : danger ? 'text-text-3 hover:text-exp-red' : 'text-text-3 hover:text-text'
              }`}
            >
              <Icon size={15} strokeWidth={isActive ? 2 : 1.5} className={`shrink-0 ${danger && isActive ? 'text-exp-red' : ''}`} />
              <span className={isActive ? '' : 'max-sm:sr-only'}>{t.label}</span>
            </button>
          );
        })}
      </div>

      {activeTab === 'account' && <AnmeldungTab />}
      {activeTab === 'ai' && <AiTab />}
      {activeTab === 'templates' && <TemplatesTab />}
      {activeTab === 'upload' && <UploadTab />}
      {activeTab === 'look' && <DarstellungTab />}
      {activeTab === 'danger' && <DeleteTab />}
    </div>
  );
}
