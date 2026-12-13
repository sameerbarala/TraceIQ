import { useQuery } from "@tanstack/react-query";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, qs } from "@/services/api";
import { Card, CardBody, CardHeader, Empty, ErrorState } from "@/components/ui";
import type { MetricSeries } from "@/types";
import { cn } from "@/lib/utils";

const MINUTES = 10;
// Both queries use the same window, rounded to 5 s, so Prometheus returns the same timestamps for each.
const metric = (name: string, end: number) => api<MetricSeries>(`/api/telemetry/metrics${qs({ metric: name,
  start: new Date((end - MINUTES * 60) * 1000).toISOString(), end: new Date(end * 1000).toISOString() })}`);
const gateway = (m?: MetricSeries) => new Map((m?.series.find((s) => s.labels.service === "api-gateway")?.points ?? []).map(([t, v]) => [t, v]));

/** Customer requests at the store's front door, split into ones that worked and ones that failed (HTTP 5xx).
 *  Real Prometheus numbers, refreshed every 5 seconds. When requests start failing, the red area jumps up. */
export function LiveErrors() {
  const q = useQuery({ queryKey: ["live-errors"], queryFn: () => { const end = Math.floor(Date.now() / 5000) * 5; return Promise.all([metric("request_rate", end), metric("error_rate", end)]); }, refetchInterval: 5000 });
  const [rr, er] = q.data ?? [];
  const share = gateway(er);
  const rows = [...gateway(rr)].sort(([a], [b]) => a - b).map(([t, total]) => {
    const failed = total * Math.min(Math.max(share.get(t) ?? 0, 0), 1);
    return { t, total, failed };
  });
  const last = rows.at(-1);
  // Red as soon as even one request failed in the last minute: no percentage allowance.
  const failing = !!last && last.failed > 0;
  const raw = last && last.total > 0 ? (last.failed / last.total) * 100 : 0;
  const pct = raw > 0 && raw < 1 ? "under 1" : String(Math.round(raw));
  const err = rr?.error ?? er?.error;
  const fmt = (v: number) => `${Number(v.toPrecision(2))}/s`;
  return (
    <Card className={cn("mt-5 transition-shadow duration-500", failing && "ring-2 ring-bad-fill")}>
      <CardHeader title="Live checkout traffic" subtitle={`Requests per second at the store's front door, last ${MINUTES} minutes. Updates every 5 seconds.`}
        action={q.data && !err && (failing
          ? <span className="flex items-center gap-2 whitespace-nowrap rounded-full bg-bad-soft px-3 py-1.5 text-[13px] font-bold text-bad" role="status"><span className="relative flex h-2.5 w-2.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-bad-fill opacity-75" /><span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-bad" /></span>Errors now: {pct}% failing</span>
          : <span className="flex items-center gap-2 whitespace-nowrap rounded-full bg-ok-soft px-3 py-1.5 text-[13px] font-bold text-ok" role="status"><span className="h-2.5 w-2.5 rounded-full bg-ok-fill" />{rows.length ? "No errors right now" : "Quiet"}</span>)} />
      <CardBody>
        {q.isError ? <ErrorState error={q.error} /> : err ? <ErrorState error={new Error(err)} />
          : q.data && !rows.length ? <Empty title="No store traffic in the last 10 minutes">Place an order in the store, or run ./fault-lab/scripts/fault.sh orders</Empty>
          : <ResponsiveContainer width="100%" height={220}>
            <AreaChart data={rows} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="#ece8f2" vertical={false} />
              <XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} tickFormatter={(t) => new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} stroke="#716e78" fontSize={11} axisLine={false} tickLine={false} minTickGap={40} />
              <YAxis stroke="#716e78" fontSize={11} axisLine={false} tickLine={false} tickFormatter={fmt} width={52} domain={[0, (max: number) => (max > 0 ? max : 1)]} />
              <Tooltip contentStyle={{ background: "#ffffff", border: "1px solid #d8d1e3", borderRadius: 10, fontSize: 12, color: "#38363d" }} labelFormatter={(t) => new Date(Number(t) * 1000).toLocaleTimeString()} formatter={(v, n) => [fmt(Number(v)), n === "failed" ? "Failed" : "All requests"]} />
              <Area type="monotone" dataKey="total" stroke="#8d83c8" strokeWidth={2} fill="#eae4f5" fillOpacity={1} isAnimationActive={false} />
              <Area type="monotone" dataKey="failed" stroke="#98404c" strokeWidth={2.5} fill="#d9828c" fillOpacity={0.9} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>}
        <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted"><span className="flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm border-2 border-brand bg-lavender" />All requests</span><span className="flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm border-2 border-bad bg-bad-fill" />Failed (server error)</span><span>Source: Prometheus</span></p>
      </CardBody>
    </Card>);
}
