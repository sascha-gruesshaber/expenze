import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { useUpdateCategoryRule, useDeleteCategoryRule, type CategoryRule } from '../../api/hooks';
import { MATCH_FIELD_LABELS, MATCH_TYPE_LABELS, RULE_DIRECTION_LABELS } from '../../lib/labels';
import { useToast } from '../layout/Toast';
import { IconButton } from '../ui/Button';
import { ConfirmDeleteButton } from '../ui/Confirm';
import { RuleForm } from './RuleForm';

export function RuleList({ rules, category }: { rules: CategoryRule[]; category: string }) {
  const [editingId, setEditingId] = useState<number | null>(null);
  const updateRule = useUpdateCategoryRule();
  const deleteRule = useDeleteCategoryRule();
  const { toast, toastError } = useToast();

  const categoryRules = rules.filter(r => r.category === category);
  if (categoryRules.length === 0) return <div className="text-[12px] text-text-3 py-2">Keine Regeln</div>;

  return (
    <div className="space-y-2">
      {categoryRules.map((rule) => editingId === rule.id ? (
        <div key={rule.id} className="bg-surface rounded-xl p-4 border border-accent/30">
          <RuleForm
            initial={rule}
            onSubmit={(data) => updateRule.mutate({ id: rule.id, ...data }, {
              onSuccess: () => { toast('Regel aktualisiert'); setEditingId(null); },
              onError: (err) => toastError(err),
            })}
            onCancel={() => setEditingId(null)}
          />
        </div>
      ) : (
        <div key={rule.id} className="flex items-center gap-3 px-3 py-2 rounded-lg bg-surface-2/50 group">
          <div className="flex-1 min-w-0">
            <code className="text-[12px] text-text font-mono break-all">{rule.pattern}</code>
            <div className="flex gap-2 mt-0.5 text-[10px] text-text-3">
              <span>{MATCH_TYPE_LABELS[rule.match_type]?.label ?? rule.match_type}</span>
              <span>{MATCH_FIELD_LABELS[rule.match_field] ?? rule.match_field}</span>
              {rule.direction && <span>{RULE_DIRECTION_LABELS[rule.direction]}</span>}
              <span title="Priorität">P{rule.priority}</span>
              {rule.is_default && <span className="px-1.5 py-0.5 bg-accent/8 text-accent rounded-sm">Standard</span>}
            </div>
          </div>
          <div className="flex gap-1 md:opacity-40 md:group-hover:opacity-100 md:focus-within:opacity-100 transition-opacity">
            <IconButton title="Regel bearbeiten" onClick={() => setEditingId(rule.id)}><Pencil size={14} /></IconButton>
            <ConfirmDeleteButton
              title="Regel löschen"
              message={<>Regel „{rule.pattern}“ löschen?</>}
              onConfirm={() => deleteRule.mutateAsync(rule.id).then(() => toast('Regel gelöscht'))}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
