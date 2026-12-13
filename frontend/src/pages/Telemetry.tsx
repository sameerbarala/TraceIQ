import { Fragment, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Search } from "lucide-react";
import { api, qs } from "@/services/api";
import { PageHeader } from "@/components/Layout";
import { Badge, Button, Card, CardBody, CardHeader, Empty, ErrorState, Input, Pager, Select, Spinner, StatusBadge, Tabs } from "@/components/ui";
import { useCheckouts } from "@/components/RecentOrders";
import { SeriesChart } from "@/components/Charts";
import { cn } from "@/lib/utils";

const RANGES = [[15, "15 min"], [60, "1 hour"], [360, "6 hours"], [1440, "24 hours"]] as const;
const SERVICES = ["api-gateway", "order-service", "payment-service"];

export function Telemetry() {
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get("tab") ?? "logs") as "logs" | "metrics" | "traces";
  return (
    <>
      <PageHeader title="Telemetry explorer" subtitle="Read-only views of ShopIQ logs (JSON files), metrics (Prometheus) and traces (Jaeger)." />
      <Tabs value={tab} onChange={(t) => setSp({ tab: t })} tabs={[{ id: "logs", label: "Logs" }, { id: "metrics", label: "Metrics" }, { id: "traces", label: "Traces" }]} />
      <div className="mt-4">{tab === "logs" ? <Logs /> : tab === "metrics" ? <Metrics /> : <Traces />}</div>
    </>);
}

interface LogRec { timestamp: string; service: string; level: string; event: string; message: string; request_id?: string; trace_id?: string; [k: string]: unknown }

function Logs() {
  const [sp, setSp] = useSearchParams();
  const [f, setF] = useState({ minutes: 60, service: sp.get("service") ?? "", level: "", q: "", trace_id: sp.get("trace") ?? "", request_id: "", page: 1 });
  const [open, setOpen] = useState<number | null>(null);
  const q = useQuery({ queryKey: ["logs", f], queryFn: () => api<{ items: LogRec[]; total: number; page: number; page_size: number; source: { status: string; detail: string } }>(`/api/telemetry/logs${qs({ ...f, page_size: 50 })}`), refetchInterval: 10000 });
  const set = (k: string, v: string | number) => setF({ ...f, [k]: v, page: 1 });
  return (
    <Card>
      <div className="flex flex-wrap gap-2 border-b border-border p-3">
        <div className="relative min-w-48 flex-1"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted" /><Input className="pl-8" placeholder="Search messages" value={f.q} onChange={(e) => set("q", e.target.value)} /></div>
        <Select value={f.service} onChange={(e) => set("service", e.target.value)} aria-label="Service"><option value="">All services</option>{SERVICES.map((s) => <option key={s}>{s}</option>)}</Select>
        <Select value={f.level} onChange={(e) => set("level", e.target.value)} aria-label="Level"><option value="">All levels</option><option>ERROR</option><option>WARNING</option><option>INFO</option></Select>
        <Select value={f.minutes} onChange={(e) => set("minutes", Number(e.target.value))} aria-label="Range">{RANGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
        <Input className="w-56" placeholder="Trace ID" value={f.trace_id} onChange={(e) => set("trace_id", e.target.value)} />
        <Input className="w-56" placeholder="Request ID" value={f.request_id} onChange={(e) => set("request_id", e.target.value)} />
      </div>
      {q.isLoading && <Spinner />}{q.isError && <div className="p-4"><ErrorState error={q.error} /></div>}
      {q.data && <>{q.data.source.status !== "ok" && <p className="px-4 pt-3 text-xs text-warn">Log source: {q.data.source.status} — {q.data.source.detail}</p>}
        {q.data.items.length ? <><div className="table-wrap"><table className="w-full text-sm"><thead className="text-left text-xs text-muted"><tr>
          {["", "Time", "Service", "Level", "Message", "Request", "Trace"].map((h) => <th key={h} className="px-3 py-2 font-bold">{h}</th>)}</tr></thead>
          <tbody>{q.data.items.map((r, i) => <Fragment key={i}>
            <tr className="cursor-pointer border-b border-border/50 hover:bg-[#f8f6fc]" onClick={() => setOpen(open === i ? null : i)}>
              <td className="pl-3">{open === i ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}</td>
              <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs text-muted">{new Date(r.timestamp).toLocaleTimeString()}</td><td className="px-3 py-1.5">{r.service}</td>
              <td className="px-3 py-1.5"><Badge t={r.level === "ERROR" ? "bad" : r.level === "WARNING" ? "warn" : "muted"}>{r.level}</Badge></td>
              <td className="max-w-lg truncate px-3 py-1.5">{r.message}</td><td className="px-3 py-1.5 font-mono text-xs text-muted">{r.request_id?.slice(0, 8) ?? "—"}</td>
              <td className="px-3 py-1.5 font-mono text-xs">{r.trace_id ? <button className="cursor-pointer text-accent" onClick={(e) => { e.stopPropagation(); setSp({ tab: "traces", trace: r.trace_id! }); }}>{r.trace_id.slice(0, 10)}</button> : "—"}</td></tr>
            {open === i && <tr><td colSpan={7} className="bg-surface-2 px-6 py-3"><pre className="overflow-auto font-mono text-xs">{JSON.stringify(r, null, 2)}</pre></td></tr>}</Fragment>)}</tbody></table></div>
          <div className="px-4"><Pager page={q.data.page} pageSize={q.data.page_size} total={q.data.total} onPage={(p) => setF({ ...f, page: p })} /></div></>
          : <Empty title="No log records match" />}</>}
    </Card>);
}

const METRICS: [string, string, (v: number) => string][] = [
  ["request_rate", "Request rate (req/s)", (v) => v.toFixed(2)], ["error_rate", "HTTP 5xx error ratio", (v) => `${(v * 100).toFixed(0)}%`],
  ["p50_latency_s", "p50 latency", (v) => `${Number((v * 1000).toPrecision(3))} ms`], ["p95_latency_s", "p95 latency", (v) => `${Number((v * 1000).toPrecision(3))} ms`],
  ["db_error_rate", "Database errors/s by kind", (v) => v.toFixed(2)], ["db_p95_latency_s", "DB p95 latency", (v) => `${Number((v * 1000).toPrecision(3))} ms`],
  ["downstream_error_rate", "Downstream call errors/s", (v) => v.toFixed(2)], ["up", "Scrape target up (availability)", (v) => v.toFixed(0)], ["pg_up", "PostgreSQL reachable (exporter)", (v) => v.toFixed(0)]];

function Metrics() {
  const [minutes, setMinutes] = useState(60);
  return (
    <>
      <div className="mb-4 flex justify-end"><Select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} aria-label="Range">{RANGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></div>
      <div className="grid gap-5 lg:grid-cols-2">{METRICS.map(([m, label, fmt]) => <MetricCard key={m} metric={m} label={label} minutes={minutes} fmt={fmt} />)}</div>
    </>);
}

function MetricCard({ metric, label, minutes, fmt }: { metric: string; label: string; minutes: number; fmt: (v: number) => string }) {
  const q = useQuery({ queryKey: ["metric", metric, minutes], queryFn: () => api<{ series: { labels: Record<string, string>; points: [number, number][] }[]; error: string | null; query: string }>(`/api/telemetry/metrics${qs({ metric, minutes })}`), refetchInterval: 15000 });
  return (
    <Card><CardHeader title={label} subtitle={q.data?.query && <code className="text-[10px]">{q.data.query}</code>} />
      <CardBody>{q.isLoading ? <Spinner /> : q.isError ? <ErrorState error={q.error} /> : q.data!.error ? <ErrorState error={new Error(q.data!.error)} /> :
        <SeriesChart format={fmt} series={q.data!.series.map((s) => ({ name: [s.labels.service ?? s.labels.component ?? s.labels.job, s.labels.kind, s.labels.target].filter(Boolean).join(" · ") || metric, points: s.points }))} />}</CardBody></Card>);
}

interface TraceSum { trace_id: string; root_service: string; root_operation: string; start: string; duration_ms: number; error: boolean; span_count: number; services: string[] }
interface Span { span_id: string; parent_id: string | null; service: string; operation: string; start_us: number; duration_ms: number; error: boolean; status_code: unknown; status_description: string | null; events: Record<string, string>[] }

function Traces() {
  const [sp, setSp] = useSearchParams();
  const [f, setF] = useState({ minutes: 60, service: "api-gateway", errors_only: false, min_duration_ms: "" });
  const sel = sp.get("trace");
  const orders = new Map((useCheckouts(f.minutes, 100).data?.items ?? []).map((o) => [o.trace_id, o.result]));
  const q = useQuery({ queryKey: ["traces", f], queryFn: () => api<{ items: TraceSum[]; source: { status: string; detail: string } }>(`/api/telemetry/traces${qs(f)}`), refetchInterval: 15000 });
  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
          <Select value={f.service} onChange={(e) => setF({ ...f, service: e.target.value })} aria-label="Service">{SERVICES.map((s) => <option key={s}>{s}</option>)}</Select>
          <Select value={f.minutes} onChange={(e) => setF({ ...f, minutes: Number(e.target.value) })} aria-label="Range">{RANGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
          <Input className="w-28" placeholder="min ms" value={f.min_duration_ms} onChange={(e) => setF({ ...f, min_duration_ms: e.target.value.replace(/\D/g, "") })} />
          <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={f.errors_only} onChange={(e) => setF({ ...f, errors_only: e.target.checked })} />errors only</label>
        </div>
        {q.isLoading && <Spinner />}{q.isError && <div className="p-4"><ErrorState error={q.error} /></div>}
        {q.data && (q.data.items.length ? <ul className="max-h-[640px] divide-y divide-border overflow-y-auto">{[...q.data.items].sort((a, b) => Date.parse(b.start) - Date.parse(a.start)).map((t) => (
          <li key={t.trace_id}><button onClick={() => setSp({ tab: "traces", trace: t.trace_id })} className={cn("w-full cursor-pointer px-4 py-2.5 text-left text-sm", sel === t.trace_id ? "bg-lavender" : "hover:bg-[#f8f6fc]")}>
            <div className="flex items-center gap-2"><span className="font-mono text-xs text-accent">{t.trace_id.slice(0, 16)}</span>{t.error && <StatusBadge s="failed" />}{orders.has(t.trace_id) && <StatusBadge s={`order ${orders.get(t.trace_id)}`} />}<span className="ml-auto tabular-nums text-xs">{t.duration_ms.toFixed(0)} ms</span></div>
            <div className="mt-0.5 text-xs text-muted">{t.root_operation} · {t.span_count} spans · {new Date(t.start).toLocaleTimeString()}</div></button></li>))}</ul>
          : <Empty title={q.data.source.status === "unavailable" ? "Jaeger unavailable" : "No traces in range"}>{q.data.source.detail}</Empty>)}
      </Card>
      {sel ? <TraceDetail id={sel} /> : <Card><Empty title="Select a trace to see its waterfall">Each bar shows how long one step of the request took.</Empty></Card>}
    </div>);
}

function TraceDetail({ id }: { id: string }) {
  const [, setSp] = useSearchParams();
  const q = useQuery({ queryKey: ["trace", id], queryFn: () => api<{ trace_id: string; spans: Span[]; duration_ms: number; error: boolean }>(`/api/telemetry/traces/${id}`) });
  if (q.isLoading) return <Card><Spinner /></Card>;
  if (q.isError) return <ErrorState error={q.error} />;
  const t = q.data!;
  const t0 = Math.min(...t.spans.map((s) => s.start_us));
  const total = Math.max(...t.spans.map((s) => s.start_us - t0 + s.duration_ms * 1000), 1);
  const ids = new Map(t.spans.map((s) => [s.span_id, s]));
  const depth = (s: Span) => { let d = 0; let c: Span | undefined = s; while (c?.parent_id && ids.has(c.parent_id)) { c = ids.get(c.parent_id); d++; } return d; };
  return (
    <Card><CardHeader title={<span className="font-mono text-xs">{t.trace_id}</span>} subtitle={`${t.spans.length} spans · ${t.duration_ms.toFixed(1)} ms`}
      action={<Button size="sm" variant="secondary" onClick={() => setSp({ tab: "logs", trace: t.trace_id })}>Related logs</Button>} />
      <CardBody className="grid gap-1.5">{t.spans.map((s) => {
        const left = ((s.start_us - t0) / total) * 100; const width = Math.max((s.duration_ms * 1000 / total) * 100, 0.5);
        return (
          <div key={s.span_id} className="grid grid-cols-[minmax(0,240px)_minmax(0,1fr)_52px] items-center gap-3 text-xs">
            <div className="truncate" style={{ paddingLeft: depth(s) * 10 }} title={`${s.service}: ${s.operation}`}><span className={s.error ? "text-bad" : "text-fg"}>{s.service}</span> <span className="text-muted">{s.operation}</span></div>
            <div className="relative h-5 rounded-sm bg-surface-2"><div className={cn("absolute h-5 rounded", s.error ? "bg-bad-fill" : "bg-brand")} style={{ left: `${left}%`, width: `${width}%` }} /></div>
            <span className="text-right font-mono text-[11px] text-muted">{s.duration_ms.toFixed(1)} ms</span>
            {(s.error && (s.status_description || s.events.length > 0)) && <div className="col-span-3 pl-4 text-[11px] text-bad">{s.status_description} {s.events.map((e) => Object.values(e).join(": ")).join(" | ")} {s.status_code ? <StatusBadge s={String(s.status_code)} /> : null}</div>}
          </div>); })}</CardBody></Card>);
}
