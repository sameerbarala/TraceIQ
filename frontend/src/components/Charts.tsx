import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Empty } from "@/components/ui";

const PALETTE: Record<string, string> = { "api-gateway": "#60a5fa", "order-service": "#a78bfa", "payment-service": "#f472b6", postgresql: "#34d399" };
const fallback = ["#60a5fa", "#a78bfa", "#f472b6", "#34d399", "#fbbf24", "#22d3ee"];

export function SeriesChart({ series, unit = "", height = 220, format }: {
  series: { name: string; points: [number, number][] }[]; unit?: string; height?: number; format?: (v: number) => string;
}) {
  const nonEmpty = series.filter((s) => s.points.length);
  if (!nonEmpty.length) return <Empty title="No data in this time range">Prometheus returned no samples for this metric.</Empty>;
  const rows = new Map<number, Record<string, number>>();
  nonEmpty.forEach((s) => s.points.forEach(([t, v]) => { const r = rows.get(t) ?? { t }; r[s.name] = v; rows.set(t, r); }));
  const data = [...rows.values()].sort((a, b) => a.t - b.t);
  const f = format ?? ((v: number) => `${Number(v.toPrecision(3))}${unit}`);
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="#1e293b" vertical={false} />
        <XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} tickFormatter={(t) => new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} stroke="#64748b" fontSize={11} />
        <YAxis stroke="#64748b" fontSize={11} tickFormatter={f} width={60} />
        <Tooltip contentStyle={{ background: "#111827", border: "1px solid #243049", fontSize: 12 }} labelFormatter={(t) => new Date(Number(t) * 1000).toLocaleTimeString()} formatter={(v) => f(Number(v))} />
        <Legend wrapperStyle={{ fontSize: 11 }} />
        {nonEmpty.map((s, i) => <Line key={s.name} type="monotone" dataKey={s.name} stroke={PALETTE[s.name] ?? fallback[i % fallback.length]} dot={false} strokeWidth={1.8} isAnimationActive={false} connectNulls />)}
      </LineChart>
    </ResponsiveContainer>);
}
