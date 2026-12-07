import { ResponsiveTreeMap } from '@nivo/treemap';
import { nivoTheme, chartColors, C } from '../../lib/colors';
import { useChartTheme } from '../../lib/theme';
import { eur0 } from '../../lib/format';
import { useCategories } from '../../api/hooks';
import { useFilters } from '../../lib/filterContext';
import { EmptyState, Loading } from '../ui/States';

interface Leaf { name: string; value: number; color: string }

export function SpendingTreemap() {
  useChartTheme();
  const { filters } = useFilters();
  const { data: categories = [], isLoading } = useCategories({ ...filters, direction: 'debit' });

  if (isLoading) return <Loading className="h-[320px]" />;
  const filtered = categories.filter(c => c.total > 0);
  if (filtered.length === 0) return <EmptyState title="Keine Ausgaben im Zeitraum" className="h-[320px]" />;

  const treeData = {
    name: 'Ausgaben',
    children: filtered.map((c, i): Leaf => ({
      name: c.category,
      value: Math.round(c.total * 100) / 100,
      color: chartColors()[i % chartColors().length],
    })),
  };

  return (
    <div className="h-[320px]">
      <ResponsiveTreeMap<typeof treeData | Leaf>
        data={treeData}
        theme={nivoTheme()}
        identity="name"
        value="value"
        valueFormat=" >-.0f"
        margin={{ top: 0, right: 0, bottom: 0, left: 0 }}
        labelSkipSize={56}
        orientLabel={false}
        label={(node) => (node.width > 90 ? `${node.id} · ${eur0(node.value)}` : `${node.id}`)}
        labelTextColor={{ from: 'color', modifiers: [['darker', 2.5]] }}
        enableParentLabel={false}
        colors={(node) => (node.data as Partial<Leaf>).color ?? C.grey}
        borderWidth={2}
        borderColor={C.surface}
        nodeOpacity={0.9}
        innerPadding={3}
        outerPadding={2}
        tooltip={({ node }) => (
          <div className="bg-surface border border-border rounded-xl px-3 py-2 shadow-lg text-[12px]">
            <strong>{node.id}</strong>
            <div className="text-text-2">{eur0(node.value)}</div>
          </div>
        )}
      />
    </div>
  );
}
