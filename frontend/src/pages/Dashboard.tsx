import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useState } from "react";
import { ArrowRight, Check, CircleHelp, Crosshair, RefreshCw, Search, TriangleAlert, type LucideIcon } from "lucide-react";
import { api, qs } from "@/services/api";
import { PageHeader, TopbarSlot } from "@/components/Layout";
import { Button, buttonClass, Card, CardBody, CardHeader, Empty, ErrorState, Select, Skeleton, StatusBadge, TraceLoader } from "@/components/ui";
import { DependencyGraph } from "@/components/DependencyGraph";
import { RecentOrders } from "@/components/RecentOrders";
import { SeriesChart } from "@/components/Charts";
import { LiveErrors } from "@/components/LiveErrors";
import { CaseProgress, Confidence, ServicePath, citationCount, duration, pathFor, serviceName, words, type StopState } from "@/features/CaseParts";
import { useAuth } from "@/features/auth/AuthContext";
import type { IncidentPrefill } from "@/pages/Incidents";
import type { IncidentDetail, RunResults, ServiceStatus } from "@/types";
import { cn, fmtMs, fmtNum, fmtPct, fmtRel, fmtUsd } from "@/lib/utils";

interface Dash {
  window: { start: string; end: string }; components: Record<string, number>; services: ServiceStatus[];
  incidents: { active: number; resolved: number; inconclusive: number; failed: number };
  recent_incidents: { id: string; number: number; title: string; severity: string; status: string; affected_service: string; created_at: string }[];
  recent_investigations: { id: string; incident_id: string; status: string; stage: string; created_at: string; duration_seconds: number | null; top_hypothesis: { component: string; category: string; validation: string } | null }[];
  latest_diagnosis: { incident_id: string; number: number; incident_status: string; affected_service: string; component: string; category: string; description: string; evidence_cited: number; duration_seconds: number | null; estimated_cost_usd: number | null; created_at: string } | null;
  benchmark: { model: string; traceiq: { correct: number; evaluated: number }; baseline: { correct: number; evaluated: number } } | null;
  series: Record<string, { service: string; points: [number, number][] }[]>; series_error: string | null;
  freshness: Record<string, { status: string; latest?: string | null; detail?: string }>; edges: { source: string; target: string }[];
}

/** One plain sentence about live health. "Unknown" is never counted as good service. */
function serviceHeadline(services: ServiceStatus[]): { text: string; panel: string; ink: string; icon: LucideIcon } {
  const names = (st: string) => services.filter((s) => s.status === st).map((s) => s.name).join(", ");
  if (names("unavailable")) return { text: `Out of service: ${names("unavailable")}`, panel: "bg-bad-soft", ink: "text-bad", icon: TriangleAlert };
  const degraded = services.filter((s) => s.status === "degraded").length;
  if (degraded) return { text: degraded > 1 ? `Disruption at ${degraded} of ${services.length} services` : `Disruption at ${names("degraded")}`, panel: "bg-bad-soft", ink: "text-bad", icon: TriangleAlert };
  if (!services.length || services.some((s) => s.status !== "healthy")) return { text: `No recent health data for ${services.filter((s) => s.status !== "healthy").map((s) => s.name).join(", ") || "any service"}`, panel: "bg-review-soft", ink: "text-review", icon: CircleHelp };
  return { text: "All services healthy", panel: "bg-sage", ink: "text-ok", icon: Check };
}

/** Turns what the dashboard shows into an incident report. It states observed health only, never a cause. */
export function prefillFrom(trouble: ServiceStatus[]): IncidentPrefill {
  const seen = trouble.map((s) => `${s.name} is ${s.status}${s.error_rate ? ` (${fmtPct(s.error_rate)} of requests failing)` : ""}`).join("; ");
  return { title: "Checkout disruption seen on the dashboard", description: `Customers may be unable to complete checkout. Observed now: ${seen}.` };
}

const CLOSED = ["resolved", "failed", "cancelled", "inconclusive"];

type Open = Dash["recent_incidents"][number];
/** The case someone is working on now. The case and its latest run come from the same endpoints as the incident page. */
function useCase(open: Open | undefined) {
  const inc = useQuery({ queryKey: ["incident", open?.id], queryFn: () => api<IncidentDetail>(`/api/incidents/${open!.id}`), enabled: !!open, refetchInterval: 10000 });
  const run = inc.data?.runs[0];
  const res = useQuery({ queryKey: ["run", run?.id, run?.status], queryFn: () => api<RunResults>(`/api/investigations/${run!.id}`), enabled: !!run });
  return { run, top: res.data?.hypotheses[0] };
}

const Fact = ({ label, children, note }: { label: string; children: React.ReactNode; note?: string }) => (
  <div><dt className="text-[13px] text-ink-2">{label}</dt><dd className="mt-0.5 text-[19px] font-extrabold leading-tight tracking-tight">{children}</dd>{note && <dd className="text-xs text-ink-2">{note}</dd>}</div>);

function CurrentIncident({ open, run, top }: { open: Open } & ReturnType<typeof useCase>) {
  const cites = citationCount(top);
  const busy = run && ["queued", "running"].includes(run.status);
  return (
    <section className="grid overflow-hidden rounded-2xl bg-lavender lg:grid-cols-[minmax(0,1fr)_300px]" aria-label="Current incident">
      <div className="flex flex-col p-6 md:p-8">
        <div className="flex flex-wrap items-center gap-2.5 text-sm"><span className="font-bold text-accent">Current incident #{open.number}</span><StatusBadge s={open.severity} /><StatusBadge s={open.status} /></div>
        <h2 className="mt-3 max-w-2xl text-[26px] font-extrabold leading-[1.12] tracking-[-0.03em] md:text-[34px]">{open.title}</h2>
        <div className="my-8"><ServicePath stops={pathFor(top?.component, open.affected_service)} /></div>
        <div className="mt-auto"><CaseProgress status={open.status} /></div>
      </div>
      <div className="flex flex-col gap-6 bg-white/55 p-6 md:p-8">
        <dl className="grid grid-cols-2 gap-5 lg:grid-cols-1">
          <Fact label="Suspected origin" note={top ? words(top.category) : undefined}>{top ? <span className="text-bad">{serviceName(top.component)}</span> : busy ? "Investigating" : "Not known yet"}</Fact>
          <Fact label="Confidence" note={top ? "Gemini's own rating" : undefined}>{top ? <Confidence level={top.model_confidence} /> : "No rating yet"}</Fact>
          <Fact label="Evidence verified">{top ? `${cites.valid} of ${cites.total} citations` : "None yet"}</Fact>
          <Fact label="Elapsed">{duration((Date.now() - Date.parse(open.created_at)) / 1000)}</Fact>
        </dl>
        {busy && <p className="flex items-center gap-3 text-[13px] text-ink-2" role="status"><TraceLoader /><span className="first-letter:uppercase">{words(run.stage)}</span></p>}
        <Link to={`/app/incidents/${open.id}`} className={buttonClass({ size: "lg" }, "mt-auto px-4 text-[15px]")}>Open the case<ArrowRight className="h-4 w-4" aria-hidden /></Link>
      </div>
    </section>);
}

const LIVE: Record<string, StopState> = { healthy: "ok", degraded: "failing", unavailable: "down" };
/** Shown when no recent case is open: what the store is doing right now. */
function LiveHealth({ services, action }: { services: ServiceStatus[]; action: React.ReactNode }) {
  const h = serviceHeadline(services);
  return (
    <section className={cn("rounded-2xl p-6 transition-colors duration-500 md:p-8", h.panel)} aria-label="Live health">
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-5">
        <div className="flex items-center gap-4"><span className={cn("flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-white/75", h.ink)}><h.icon className="h-7 w-7" strokeWidth={2.4} aria-hidden /></span>
          <div><h2 className="text-[26px] font-extrabold leading-[1.1] tracking-[-0.03em] md:text-[36px]">{h.text}</h2><p className="mt-1 text-[15px] text-ink-2">{LIVE_NOTE[h.panel] ?? ""}</p></div></div>
        {action}
      </div>
      <div className="mt-8"><ServicePath stops={Object.fromEntries(services.map((s) => [s.id, LIVE[s.status] ?? "unknown"]))} labels={{ ok: "Healthy", failing: "Errors in the last 2 min", unknown: "No recent data" }} /></div>
    </section>);
}
const LIVE_NOTE: Record<string, string> = { "bg-sage": "No current incident.", "bg-warn-soft": "Several services may be reporting one failure.", "bg-bad-soft": "Other services may fail because of it." };

/** Live numbers in one row. A cell is marked only when its third value says there is a problem. */
const Numbers = ({ cells, note }: { cells: [string, string | number, boolean?][]; note: React.ReactNode }) => (
  <Card className="mt-5"><dl className="grid grid-cols-2 gap-y-5 px-6 pt-5 sm:grid-cols-3 xl:grid-cols-6">
    {cells.map(([label, value, alert]) => (
      <div key={label} className="flex flex-col-reverse justify-end"><dt className="text-[13px] text-muted">{label}</dt>
        <dd className={cn("flex items-center gap-1.5 text-[26px] font-extrabold tabular-nums leading-tight tracking-tight", alert && "text-warn")}>{value}{alert && <TriangleAlert className="h-[18px] w-[18px]" aria-label="needs attention" />}</dd></div>))}</dl>
    <p className="px-6 pb-4 pt-4 text-[13px] text-muted">{note}</p></Card>);

/** Where the alarm was seen and where the cause was found: the one thing TraceIQ exists to show. */
function LatestDiagnosis({ x, name }: { x: Dash["latest_diagnosis"]; name: (id: string) => string }) {
  if (!x) return <Card><CardHeader title="Latest diagnosis" /><Empty title="No diagnosis yet">Finished investigations show their answer here.</Empty></Card>;
  return (
    <Card className="flex flex-col"><CardHeader title="Latest diagnosis" subtitle={`Case #${x.number}, ${fmtRel(x.created_at)}`} action={<StatusBadge s={x.incident_status} />} />
      <div className="flex flex-1 flex-col px-5 pb-5 pt-2">
        <ol className="grid gap-6">
          <li className="relative pl-12 before:absolute before:-bottom-7 before:left-[15px] before:top-8 before:w-1 before:bg-brand"><span className="absolute left-0 top-0.5 flex h-[34px] w-[34px] items-center justify-center rounded-full border-[3px] border-warn-fill bg-warn-soft text-warn"><TriangleAlert className="h-3.5 w-3.5" strokeWidth={2.6} aria-hidden /></span><span className="text-[13px] text-muted">Alarm seen at</span><p className="font-bold leading-snug">{name(x.affected_service)}</p></li>
          <li className="relative pl-12"><span className="absolute left-0 top-0.5 flex h-[34px] w-[34px] items-center justify-center rounded-full border-[3px] border-bad-fill bg-bad-soft text-bad"><Crosshair className="h-4 w-4" strokeWidth={2.6} aria-hidden /></span><span className="text-[13px] text-muted">Likely root cause</span>
            <p className="text-[25px] font-extrabold leading-tight tracking-[-0.03em]">{name(x.component)}</p><p className="font-bold text-bad first-letter:uppercase">{words(x.category)}</p></li>
        </ol>
        <p className="mt-4 line-clamp-5 text-sm leading-relaxed text-ink-2">{x.description}</p>
        <dl className="mt-auto grid grid-cols-3 gap-3 pt-5 text-sm">
          {[["Evidence cited", x.evidence_cited], ["Time taken", x.duration_seconds ? `${x.duration_seconds.toFixed(1)} s` : "n/a"], ["Est. cost", fmtUsd(x.estimated_cost_usd)]].map(([l, v]) => (
            <div key={l} className="flex flex-col-reverse justify-end"><dt className="text-xs text-muted">{l}</dt><dd className="text-lg font-extrabold tabular-nums">{v}</dd></div>))}
        </dl>
        <Link to={`/app/incidents/${x.incident_id}`} className="mt-4 w-fit text-sm font-bold text-accent">Check the evidence</Link>
      </div>
    </Card>);
}

/** Benchmark score as one mark per test fault, so the misses are as visible as the hits. */
function BenchmarkScore({ b }: { b: Dash["benchmark"] }) {
  return (
    <Card><CardHeader title="Right first time" subtitle={b ? `Latest benchmark, ${b.traceiq.evaluated} scenarios, ${b.model}` : "Benchmark"} action={<Link to="/app/evaluation" className="whitespace-nowrap text-[13px] font-bold text-accent">Every result</Link>} />
      {b ? <CardBody className="grid gap-5">
        {([["TraceIQ", b.traceiq, "bg-primary"], ["One plain Gemini prompt", b.baseline, "bg-[#aaa4b8]"]] as const).map(([label, s, fill]) => (
          <div key={label}><p className="flex items-baseline justify-between gap-3 text-sm font-bold">{label}<span className="text-2xl font-extrabold tabular-nums">{s.correct}<span className="text-base font-semibold text-muted"> of {s.evaluated}</span></span></p>
            <div className="mt-1.5 flex gap-1" aria-hidden>{Array.from({ length: s.evaluated }, (_, i) => <span key={i} className={cn("h-3.5 flex-1 rounded-[4px]", i < s.correct ? fill : "bg-[#eeebf3]")} />)}</div></div>))}
        <p className="text-xs text-muted">Each scenario was run once, so this is a measurement, not proof of a general advantage.</p>
      </CardBody> : <Empty title="Not measured yet">No benchmark has finished, so there is no score to show.</Empty>}
    </Card>);
}

export function Dashboard() {
  const [minutes, setMinutes] = useState(60);
  const [service, setService] = useState("");
  const q = useQuery({ queryKey: ["dashboard", minutes, service], queryFn: () => api<Dash>(`/api/dashboard${qs({ minutes, service })}`), refetchInterval: 5000 });
  const deps = useQuery({ queryKey: ["deps"], queryFn: () => api<{ observed: { source: string; target: string; calls: number }[] }>("/api/dependencies"), refetchInterval: 30000 });
  const d = q.data;
  const { can, me } = useAuth();
  const name = (id: string) => d?.services.find((s) => s.id === id)?.name ?? id;
  const gw = d?.services.find((s) => s.id === "api-gateway");
  const trouble = d?.services.filter((s) => s.status === "unavailable" || s.status === "degraded") ?? [];
  const ser = (k: string) => (d?.series[k] ?? []).map((s) => ({ name: s.service, points: s.points }));
  const open = d?.recent_incidents.find((i) => !CLOSED.includes(i.status));
  const current = useCase(open);
  const live = d && serviceHeadline(d.services);
  const LiveIcon = live?.icon ?? Check;
  const action = can("incident.write") && (trouble.length
    ? <Link to="/app/incidents/new" state={{ prefill: prefillFrom(trouble) }} className={buttonClass({ size: "lg" })}><Search className="h-4 w-4" />Investigate this</Link>
    : <Link to="/app/incidents/new" className={buttonClass({ variant: "secondary" })}>Report an incident</Link>);
  return (
    <>
      <TopbarSlot>
        <Select value={service} onChange={(e) => setService(e.target.value)} aria-label="Service filter"><option value="">All services</option>
          {["api-gateway", "order-service", "payment-service"].map((s) => <option key={s}>{s}</option>)}</Select>
        <Select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} aria-label="Time range">
          {[[15, "Last 15 min"], [60, "Last hour"], [360, "Last 6 hours"], [1440, "Last 24 hours"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
        <Button variant="secondary" size="icon" className="h-10 w-10" onClick={() => q.refetch()} disabled={q.isFetching} aria-label="Refresh"><RefreshCw className={cn("h-4 w-4", q.isFetching && "animate-spin")} /></Button>
      </TopbarSlot>
      <PageHeader title="Dashboard" subtitle="Live state of the monitored ShopIQ environment, from Prometheus, Jaeger, logs and health checks." />
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isLoading && <div className="grid gap-5" role="status" aria-label="Loading the dashboard"><Skeleton className="h-72 rounded-2xl" /><Skeleton className="h-28" /><div className="grid gap-5 xl:grid-cols-3"><Skeleton className="h-96 xl:col-span-2" /><Skeleton className="h-96" /></div></div>}
      {d && <>
        {me?.user.role === "viewer" && <p className="mb-4 rounded-lg bg-powder px-4 py-3 text-sm">You have view access. To report and investigate incidents, ask an administrator for the Engineer role.</p>}
        {open ? <CurrentIncident open={open} {...current} /> : <LiveHealth services={d.services} action={action} />}
        {open && <div className="mt-5 flex flex-wrap items-center justify-between gap-4 px-1"><p className={cn("flex items-center gap-2 font-bold", live!.ink)}><LiveIcon className="h-[18px] w-[18px]" strokeWidth={2.6} aria-hidden />{live!.text}</p>{action}</div>}
        <Numbers cells={[
          ["Services healthy", `${d.components.healthy ?? 0}/${d.components.total}`, (d.components.healthy ?? 0) < d.components.total],
          ["Requests per second", fmtNum(gw?.request_rate)], ["Failed requests", gw?.error_rate === 1 ? "100%" : fmtPct(gw?.error_rate), (gw?.error_rate ?? 0) > 0],
          ["Open incidents", d.incidents.active], ["Resolved", d.incidents.resolved], ["Inconclusive", d.incidents.inconclusive]]}
          note={gw?.p95_latency_s == null ? "The store is quiet: no requests in the last few minutes, so there is no response time to show."
            : <>API Gateway response time: half under {fmtMs(gw.p50_latency_s)}, 95% under {fmtMs(gw.p95_latency_s)}</>} />
        <LiveErrors />
        <div className="mt-5 grid gap-5 xl:grid-cols-3">
          <Card className="xl:col-span-2"><CardHeader title="Service map" subtitle="How an order travels through the store, live" action={<Link to="/app/services" className="whitespace-nowrap text-[13px] font-bold text-accent">Open map</Link>} />
            <CardBody><DependencyGraph services={d.services} edges={d.edges} observed={deps.data?.observed} suspect={open && trouble.length ? current.top?.component : null} height={400} /></CardBody></Card>
          <LatestDiagnosis x={d.latest_diagnosis} name={name} />
        </div>
        <div className="mt-5 grid gap-5 xl:grid-cols-3">
          <div className="min-w-0 xl:col-span-2 [&>*]:h-full"><RecentOrders minutes={minutes} /></div>
          <div className="grid content-start gap-5"><BenchmarkScore b={d.benchmark} />
            <Card><CardHeader title="Telemetry freshness" subtitle="Missing data is never treated as healthy" />
              <CardBody className="grid gap-3 text-sm">{Object.entries(d.freshness).map(([k, v]) => (
                <div key={k} className="flex items-center justify-between"><span className="capitalize">{k}</span>
                  <span className="flex items-center gap-2 text-xs text-muted">{v.latest && `latest ${fmtRel(v.latest)}`}<StatusBadge s={v.status} /></span></div>))}</CardBody></Card></div>
        </div>
        {d.series_error && <div className="mt-5"><ErrorState error={new Error(d.series_error)} /></div>}
        <div className="mt-5 grid gap-5 lg:grid-cols-3">
          <Card><CardHeader title="Request rate" subtitle="req/s per service" /><CardBody><SeriesChart series={ser("request_rate")} /></CardBody></Card>
          <Card><CardHeader title="Error rate" subtitle="share of HTTP 5xx" /><CardBody><SeriesChart series={ser("error_rate")} format={(v) => `${(v * 100).toFixed(0)}%`} /></CardBody></Card>
          <Card><CardHeader title="p95 latency" subtitle="seconds" /><CardBody><SeriesChart series={ser("p95_latency_s")} unit="s" /></CardBody></Card>
        </div>
        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <Card><CardHeader title="Recent incidents" action={<Link to="/app/incidents" className="whitespace-nowrap text-[13px] font-bold text-accent">All incidents</Link>} />
            {d.recent_incidents.length ? <ul className="divide-y divide-border/60">{d.recent_incidents.map((i) => (
              <li key={i.id}><Link to={`/app/incidents/${i.id}`} className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-[#f8f6fc]">
                <StatusBadge s={i.severity} /><span className="flex-1 truncate font-semibold">#{i.number} {i.title}</span><StatusBadge s={i.status} /><span className="text-xs text-muted">{fmtRel(i.created_at)}</span></Link></li>))}</ul>
              : <Empty title="No incidents yet"><Link to="/app/incidents/new" className="text-accent">Report an incident</Link></Empty>}</Card>
          <Card><CardHeader title="Recent investigation activity" />
            {d.recent_investigations.length ? <ul className="divide-y divide-border/60">{d.recent_investigations.map((r) => (
              <li key={r.id}><Link to={`/app/incidents/${r.incident_id}`} className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-[#f8f6fc]">
                <StatusBadge s={r.status} /><span className="flex-1 truncate text-muted">{r.top_hypothesis ? <>top: <span className="text-fg">{r.top_hypothesis.component}</span> · {r.top_hypothesis.category.replace(/_/g, " ")}</> : r.stage.replace(/_/g, " ")}</span>
                <span className="text-xs text-muted">{r.duration_seconds ? `${r.duration_seconds}s` : ""} {fmtRel(r.created_at)}</span></Link></li>))}</ul>
              : <Empty title="No investigations yet" />}</Card>
        </div>
      </>}
    </>);
}
