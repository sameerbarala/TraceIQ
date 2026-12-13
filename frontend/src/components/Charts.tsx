import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Empty } from "@/components/ui";

// Checked for colour-vision deficiency on white (all pairs of the three services). Kept away from the rose, peach and sage used for state.
const PALETTE: Record<string, string> = { "api-gateway": "#7466bd", "order-service": "#1e9daa", "payment-service": "#bc7a4e", postgresql: "#5d5a66" };
const fallback = ["#7466bd", "#1e9daa", "#bc7a4e", "#5d5a66"];

export function SeriesChart({ series, unit = "", height = 240, format }: {
  series: { name: string; points: [number, number][] }[]; unit?: string; height?: number; format?: (v: number) => string;
}) {
  const nonEmpty = series.filter((s) => s.points.length);
  if (!nonEmpty.length) return <Empty title="No data in this time range">Prometheus returned no samples for this metric.</Empty>;
  const rows = new Map<number, Record<string, number>>();
  nonEmpty.forEach((s) => s.points.forEach(([t, v]) => { const r = rows.get(t) ?? { t }; r[s.name] = v; rows.set(t, r); }));
  const sorted = [...rows.values()].sort((a, b) => a.t - b.t);
  // No samples means no line: an empty row breaks it, so a quiet period is never drawn as if it had been measured.
  const step = Math.min(...sorted.slice(1).map((r, i) => r.t - sorted[i].t));
  const data = sorted.flatMap((r, i) => (i && r.t - sorted[i - 1].t > step * 3 ? [{ t: sorted[i - 1].t + step }, r] : [r]));
  const f = format ?? ((v: number) => `${Number(v.toPrecision(3))}${unit}`);
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="#ece8f2" vertical={false} />
        <XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} tickFormatter={(t) => new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} stroke="#716e78" fontSize={11} axisLine={false} tickLine={false} minTickGap={32} />
        {/* An idle service is a flat zero line; without a floor the axis would invent a 0 to 4 scale. */}
        <YAxis stroke="#716e78" fontSize={11} axisLine={false} tickLine={false} tickFormatter={f} width={60} domain={[0, (max: number) => (max > 0 ? max : 1)]} />
        <Tooltip contentStyle={{ background: "#ffffff", border: "1px solid #d8d1e3", borderRadius: 10, fontSize: 12, color: "#38363d" }} itemStyle={{ color: "#38363d" }} labelFormatter={(t) => new Date(Number(t) * 1000).toLocaleTimeString()} formatter={(v) => f(Number(v))} />
        <Legend iconType="plainline" wrapperStyle={{ fontSize: 12, paddingTop: 10 }} formatter={(v) => <span style={{ color: "#38363d" }}>{v}</span>} />
        {nonEmpty.map((s, i) => <Line key={s.name} type="monotone" dataKey={s.name} stroke={PALETTE[s.name] ?? fallback[i % fallback.length]} dot={false} strokeWidth={2} isAnimationActive={false} />)}
      </LineChart>
    </ResponsiveContainer>);
}
