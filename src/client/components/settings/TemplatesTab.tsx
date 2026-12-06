import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useBankTemplates } from '../../api/hooks';
import type { BankTemplate } from '../../api/hooks';
import ManualTemplateWizard from '../templates/ManualTemplateWizard';
import { PdfParserSection } from '../templates/PdfParsers';
import { Button } from '../ui/Button';
import { SectionLabel } from '../ui/Card';
import { TemplateCard } from './TemplateCard';

function Group({ title, templates, readOnly }: { title: string; templates: BankTemplate[]; readOnly?: boolean }) {
  if (templates.length === 0) return null;
  return (
    <div>
      <SectionLabel>{title}</SectionLabel>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {templates.map(t => <TemplateCard key={t.id} template={t} readOnly={readOnly} />)}
      </div>
    </div>
  );
}

export function TemplatesTab() {
  const { data: templates = [] } = useBankTemplates();
  const [showWizard, setShowWizard] = useState(false);

  return (
    <div>
      <div className="flex items-center justify-between gap-3 mb-5">
        <p className="text-[13px] text-text-3">{templates.length === 1 ? '1 Vorlage' : `${templates.length} Vorlagen`}</p>
        <Button variant="secondary" icon={<Plus size={15} />} onClick={() => setShowWizard(true)}>CSV-Vorlage anlegen</Button>
      </div>

      <div className="space-y-6">
        <PdfParserSection />
        <Group title="Eingebaute Formate" templates={templates.filter(t => t.is_builtin)} readOnly />
        <Group title="CSV-Vorlagen von der KI" templates={templates.filter(t => !t.is_builtin && t.is_ai_generated)} />
        <Group title="Eigene CSV-Vorlagen" templates={templates.filter(t => !t.is_builtin && !t.is_ai_generated)} />
      </div>

      {showWizard && <ManualTemplateWizard onClose={() => setShowWizard(false)} />}
    </div>
  );
}
