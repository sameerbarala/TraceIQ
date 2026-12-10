import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useState } from "react";
import { Activity, AlertOctagon, CheckCircle2, CircleHelp, RefreshCw, Server, XCircle } from "lucide-react";
import { api, qs } from "@/services/api";
import { PageHeader } from "@/components/Layout";
import { Button, Card, CardBody, CardHeader, Empty, ErrorState, Select, Skeleton, Stat, StatusBadge } from "@/components/ui";
import { DependencyGraph } from "@/components/DependencyGraph";
import { SeriesChart } from "@/components/Charts";
import type { ServiceStatus } from "@/types";
import { fmtMs, fmtNum, fmtPct, fmtRel } from "@/lib/utils";

interface Dash {
  window: { start: string; end: string }; components: Record<string, number>; services: ServiceStatus[];
  incidents: { active: number; resolved: number; inconclusive: number; failed: number };
  recent_incidents: { id: string; number: number; title: string; severity: string; status: string; affected_service: string; created_at: string }[];
  recent_investigations: { id: string; incident_id: string; status: string; stage: string; created_at: string; duration_seconds: number | null; top_hypothesis: { component: string; category: string; validation: string } | null }[];
  series: Record<string, { service: string; points: [number, number][] }[]>; series_error: string | null;
  freshness: Record<string, { status: string; latest?: string | null; detail?: string }>; edges: { source: string; target: string }[];
}

export function Dashboard() {
  const [minutes, setMinutes] = useState(60);
  const [service, setService] = useState("");
  const q = useQuery({ queryKey: ["dashboard", minutes, service], queryFn: () => api<Dash>(`/api/dashboard${qs({ minutes, service })}`), refetchInterval: 15000 });
  const d = q.data;
  const gw = d?.services.find((s) => s.id === "api-gateway");
  const ser = (k: string) => (d?.series[k] ?? []).map((s) => ({ name: s.service, points: s.points }));
  return (
    <>
      <PageHeader title="Dashboard" subtitle="Live state of the monitored ShopIQ environment. Values come from Prometheus, Jaeger, logs and health checks."
        actions={<>
          <Select value={service} onChange={(e) => setService(e.target.value)} aria-label="Service filter"><option value="">All services</option>
            {["api-gateway", "order-service", "payment-service"].map((s) => <option key={s}>{s}</option>)}</Select>
          <Select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} aria-label="Time range">
            {[[15, "Last 15 min"], [60, "Last hour"], [360, "Last 6 hours"], [1440, "Last 24 hours"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
          <Button variant="secondary" onClick={() => q.refetch()} loading={q.isFetching}><RefreshCw className="h-4 w-4" />Refresh</Button></>} />
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isLoading && <div className="grid gap-4 md:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-24" />)}</div>}
      {d && <>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4 xl:grid-cols-8">
          <Stat label="Components" value={d.components.total} icon={<Server className="h-4 w-4" />} />
          <Stat label="Healthy" value={d.components.healthy ?? 0} tone="ok" icon={<CheckCircle2 className="h-4 w-4" />} />
          <Stat label="Degraded" value={d.components.degraded ?? 0} tone={(d.components.degraded ?? 0) ? "warn" : undefined} />
          <Stat label="Unavailable" value={d.components.unavailable ?? 0} tone={(d.components.unavailable ?? 0) ? "bad" : undefined} icon={<XCircle className="h-4 w-4" />} />
          <Stat label="Active incidents" value={d.incidents.active} icon={<AlertOctagon className="h-4 w-4" />} />
          <Stat label="Resolved" value={d.incidents.resolved} />
          <Stat label="Inconclusive" value={d.incidents.inconclusive} icon={<CircleHelp className="h-4 w-4" />} />
          <Stat label="Gateway req/s" value={fmtNum(gw?.request_rate)} sub={<>err {fmtPct(gw?.error_rate)} · p50 {fmtMs(gw?.p50_latency_s)} · p95 {fmtMs(gw?.p95_latency_s)}</>} icon={<Activity className="h-4 w-4" />} />
        </div>
        <div className="mt-6 grid gap-6 xl:grid-cols-3">
          <Card className="xl:col-span-2"><CardHeader title="Service dependency graph" subtitle="Configured calls; animated edges were also observed in recent traces" action={<Link to="/app/services" className="text-xs text-accent">Open map →</Link>} />
            <CardBody><DependencyGraph services={d.services} edges={d.edges} height={260} /></CardBody></Card>
          <Card><CardHeader title="Telemetry freshness" subtitle="Missing data is never treated as healthy" />
            <CardBody className="grid gap-3 text-sm">{Object.entries(d.freshness).map(([k, v]) => (
              <div key={k} className="flex items-center justify-between"><span className="capitalize">{k}</span>
                <span className="flex items-center gap-2 text-xs text-muted">{v.latest && `latest ${fmtRel(v.latest)}`}<StatusBadge s={v.status} /></span></div>))}
              <div className="mt-2 border-t border-border pt-3">{d.services.map((s) => (
                <div key={s.id} className="flex items-center justify-between py-1"><span>{s.name}</span><StatusBadge s={s.status} /></div>))}</div>
            </CardBody></Card>
        </div>
        {d.series_error && <div className="mt-6"><ErrorState error={new Error(d.series_error)} /></div>}
        <div className="mt-6 grid gap-6 lg:grid-cols-3">
          <Card><CardHeader title="Request rate" subtitle="req/s per service" /><CardBody><SeriesChart series={ser("request_rate")} /></CardBody></Card>
          <Card><CardHeader title="Error rate" subtitle="share of HTTP 5xx" /><CardBody><SeriesChart series={ser("error_rate")} format={(v) => `${(v * 100).toFixed(0)}%`} /></CardBody></Card>
          <Card><CardHeader title="p95 latency" subtitle="seconds" /><CardBody><SeriesChart series={ser("p95_latency_s")} unit="s" /></CardBody></Card>
        </div>
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <Card><CardHeader title="Recent incidents" action={<Link to="/app/incidents" className="text-xs text-accent">All incidents →</Link>} />
            {d.recent_incidents.length ? <ul className="divide-y divide-border">{d.recent_incidents.map((i) => (
              <li key={i.id}><Link to={`/app/incidents/${i.id}`} className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-surface-2">
                <StatusBadge s={i.severity} /><span className="flex-1 truncate">#{i.number} {i.title}</span><StatusBadge s={i.status} /><span className="text-xs text-muted">{fmtRel(i.created_at)}</span></Link></li>))}</ul>
              : <Empty title="No incidents yet"><Link to="/app/incidents/new" className="text-accent">Report an incident</Link></Empty>}</Card>
          <Card><CardHeader title="Recent investigation activity" />
            {d.recent_investigations.length ? <ul className="divide-y divide-border">{d.recent_investigations.map((r) => (
              <li key={r.id}><Link to={`/app/incidents/${r.incident_id}`} className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-surface-2">
                <StatusBadge s={r.status} /><span className="flex-1 truncate text-muted">{r.top_hypothesis ? <>top: <span className="text-fg">{r.top_hypothesis.component}</span> · {r.top_hypothesis.category.replace(/_/g, " ")}</> : r.stage.replace(/_/g, " ")}</span>
                <span className="text-xs text-muted">{r.duration_seconds ? `${r.duration_seconds}s` : ""} {fmtRel(r.created_at)}</span></Link></li>))}</ul>
              : <Empty title="No investigations yet" />}</Card>
        </div>
      </>}
    </>);
}
