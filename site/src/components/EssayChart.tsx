import { useState } from 'react';
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, LabelList } from 'recharts';

/**
 * A chart embedded in the essay markdown as a fenced ```chart block holding
 * this JSON spec. Colours are named roles resolved to CSS variables (see
 * `--viz-*` in index.css) so light and dark mode each get their own steps.
 */
export interface EssayChartSpec {
  type: 'line' | 'bar';
  title: string;
  /** One line under the title: what is measured, in what unit. */
  subtitle?: string;
  /** Key of the category (x for lines, bar label for bars). */
  x: string;
  xLabel?: string;
  /** Only these x values get a tick (lines with many points). */
  ticks?: string[];
  /** Suffix for values in labels, tooltip and table, e.g. "%". */
  unit?: string;
  yMin?: number;
  series: { key: string; name: string; color: 'izzy' | 'dad' | '1' | '2' | '3' }[];
  data: Record<string, string | number | null>[];
  note?: string;
}

const colorVar = (c: string) => `var(--viz-${c})`;
const fmt = (v: unknown, unit = '') => (typeof v === 'number' ? v.toLocaleString() + unit : v == null ? '–' : String(v));

function ChartTooltip({ active, payload, label, spec }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-surface border border-border rounded-xl shadow-lg px-3 py-2 text-sm font-sans not-italic">
      <p className="font-semibold text-foreground mb-1">{spec.xLabel ? `${spec.xLabel} ${label}` : label}</p>
      {payload.map((p: any) => (
        <p key={p.dataKey} className="flex items-center gap-2 text-foreground">
          <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: p.color }} />
          {spec.series.length > 1 && <span className="text-muted">{p.name}</span>}
          <span className="font-semibold tabular-nums">{fmt(p.value, spec.unit)}</span>
        </p>
      ))}
    </div>
  );
}

export default function EssayChart({ spec }: { spec: EssayChartSpec }) {
  const [showTable, setShowTable] = useState(false);
  const multi = spec.series.length > 1;
  const last = spec.data.length - 1;
  // End labels of lines that finish close together are nudged apart.
  // A series may stop early (null values): its label sits on its own last point.
  const lastIdx = spec.series.map((s) => spec.data.reduce((acc, r, i) => (typeof r[s.key] === 'number' ? i : acc), -1));
  const ends = spec.series.map((s, i) => Number(spec.data[lastIdx[i]]?.[s.key]));
  const all = spec.data.flatMap((r) => spec.series.map((s) => r[s.key])).filter((v): v is number => typeof v === 'number');
  const span = Math.max(...all) - Math.min(spec.yMin ?? 0, ...all) || 1;
  const nudge = (i: number) => {
    const rival = (j: number) => j !== i && lastIdx[j] === lastIdx[i] && Math.abs(ends[j] - ends[i]) < span * 0.07;
    if (!ends.some((_, j) => rival(j))) return 4;
    return ends.some((v, j) => rival(j) && (v > ends[i] || (v === ends[i] && j < i))) ? 13 : -5;
  };
  const axis = { stroke: 'var(--viz-axis)', fontSize: 12, tickLine: false, axisLine: false } as const;

  return (
    <figure className="not-prose my-8 font-sans not-italic">
      <figcaption className="mb-3">
        <p className="text-base font-semibold text-foreground">{spec.title}</p>
        {spec.subtitle && <p className="text-sm text-muted">{spec.subtitle}</p>}
      </figcaption>

      {multi && (
        <ul className="flex flex-wrap gap-x-5 gap-y-1 mb-2 ml-0! list-none! text-sm text-foreground">
          {spec.series.map((s) => (
            <li key={s.key} className="flex items-center gap-2 mb-0!">
              <span className="inline-block w-3 h-3 rounded-full" style={{ background: colorVar(s.color) }} />
              {s.name}
            </li>
          ))}
        </ul>
      )}

      <div style={{ height: spec.type === 'bar' ? 56 * spec.data.length + 24 : 300 }}>
        <ResponsiveContainer width="100%" height="100%">
          {spec.type === 'bar' ? (
            <BarChart data={spec.data} layout="vertical" margin={{ top: 4, right: 64, bottom: 4, left: 8 }} barCategoryGap={10}>
              <XAxis type="number" hide domain={[0, 'dataMax']} />
              <YAxis type="category" dataKey={spec.x} width={150} {...axis} stroke="var(--foreground)" fontSize={13} />
              <Tooltip content={<ChartTooltip spec={spec} />} cursor={{ fill: 'var(--brand)', opacity: 0.06 }} />
              {spec.series.map((s) => (
                <Bar key={s.key} dataKey={s.key} name={s.name} fill={colorVar(s.color)} radius={[0, 4, 4, 0]} barSize={26} isAnimationActive={false}>
                  <LabelList dataKey={s.key} position="right" formatter={(v: any) => fmt(v, spec.unit)} fill="var(--foreground)" fontSize={13} />
                </Bar>
              ))}
            </BarChart>
          ) : (
            <LineChart data={spec.data} margin={{ top: 12, right: multi ? 56 : 52, bottom: 4, left: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--viz-grid)" />
              <XAxis dataKey={spec.x} ticks={spec.ticks} interval={spec.ticks ? 0 : 'preserveStartEnd'} {...axis} />
              <YAxis width={44} domain={[spec.yMin ?? 0, 'auto']} tickFormatter={(v) => fmt(v)} {...axis} />
              <Tooltip content={<ChartTooltip spec={spec} />} cursor={{ stroke: 'var(--viz-axis)', strokeDasharray: '3 3' }} />
              {spec.series.map((s, si) => (
                <Line
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  name={s.name}
                  stroke={colorVar(s.color)}
                  strokeWidth={2}
                  dot={spec.data.length <= 12 ? { r: 3, strokeWidth: 0, fill: colorVar(s.color) } : false}
                  activeDot={{ r: 5, stroke: 'var(--surface)', strokeWidth: 2 }}
                  isAnimationActive={false}
                  label={(p: any) =>
                    p.index === lastIdx[si] ? (
                      <text x={p.x + 8} y={p.y} dy={nudge(si)} fontSize={12} fill="var(--foreground)">
                        {fmt(p.value, spec.unit)}
                      </text>
                    ) : (
                      <g />
                    )
                  }
                />
              ))}
            </LineChart>
          )}
        </ResponsiveContainer>
      </div>

      <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm text-muted">
        <span>{spec.note}</span>
        <button type="button" onClick={() => setShowTable((v) => !v)} className="underline decoration-dotted underline-offset-4 hover:text-brand" aria-expanded={showTable}>
          {showTable ? 'Hide the numbers' : 'Show the numbers'}
        </button>
      </div>
      {showTable && (
        <table className="mt-3">
          <thead>
            <tr>
              <th>{spec.xLabel ?? ''}</th>
              {spec.series.map((s) => (
                <th key={s.key}>{s.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {spec.data.map((row, i) => (
              <tr key={i}>
                <td>{row[spec.x]}</td>
                {spec.series.map((s) => (
                  <td key={s.key} className="tabular-nums">{fmt(row[s.key], spec.unit)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </figure>
  );
}
