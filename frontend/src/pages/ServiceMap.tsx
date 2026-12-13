import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "@/services/api";
import { PageHeader } from "@/components/Layout";
import { Badge, Button, Card, CardBody, CardHeader, ErrorState, Sheet, Spinner, StatusBadge } from "@/components/ui";
import { DependencyGraph } from "@/components/DependencyGraph";
import type { ServiceStatus } from "@/types";
import { fmtMs, fmtNum, fmtPct } from "@/lib/utils";

interface Deps { configured: { source: string; target: string; protocol: string; observed_in_traces: boolean | null }[]; observed: { source: string; target: string; calls: number }[]; observed_error: string | null; note: string }

export function ServiceMap() {
  const [sel, setSel] = useState<string | null>(null);
  const s = useQuery({ queryKey: ["svc-health"], queryFn: () => api<{ services: ServiceStatus[]; checked_at: string }>("/api/services/health"), refetchInterval: 10000 });
  const d = useQuery({ queryKey: ["deps"], queryFn: () => api<Deps>("/api/dependencies"), refetchInterval: 30000 });
  const svc = s.data?.services.find((x) => x.id === sel);
  return (
    <>
      <PageHeader title="Service dependency map" subtitle="Configured ShopIQ topology compared with dependencies observed in Jaeger traces. Click a component for details."
        actions={<Button variant="secondary" onClick={() => { s.refetch(); d.refetch(); }}>Refresh</Button>} />
      {(s.isError || d.isError) && <ErrorState error={s.error ?? d.error} />}
      {s.data && d.data ? <>
        <Card><CardBody><DependencyGraph services={s.data.services} edges={d.data.configured} observed={d.data.observed} onSelect={setSel} height={420} /></CardBody></Card>
        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <Card><CardHeader title="Configured vs observed dependencies" subtitle={d.data.note} />
            <table className="w-full text-sm"><tbody>{d.data.configured.map((e) => (
              <tr key={e.source + e.target} className="border-b border-border/60"><td className="px-5 py-2">{e.source} → {e.target}</td><td className="px-5 py-2"><Badge t="muted">{e.protocol}</Badge></td>
                <td className="px-5 py-2">{e.observed_in_traces === null ? <Badge t="muted">DB client span</Badge> : e.observed_in_traces ? <Badge t="ok">observed</Badge> : <Badge t="warn">not observed recently</Badge>}</td></tr>))}</tbody></table>
            {d.data.observed_error && <p className="p-4 text-xs text-warn">{d.data.observed_error}</p>}
            {d.data.observed.filter((o) => !d.data!.configured.some((c) => c.source === o.source && c.target === o.target)).map((o) => <p key={o.source + o.target} className="px-5 py-2 text-xs text-warn">Observed but not configured: {o.source} → {o.target}</p>)}</Card>
          <Card><CardHeader title="Components" subtitle={`checked ${new Date(s.data.checked_at).toLocaleTimeString()}`} />
            <ul className="divide-y divide-border/60">{s.data.services.map((x) => <li key={x.id}><button onClick={() => setSel(x.id)} className="flex w-full cursor-pointer items-center justify-between px-5 py-3 text-sm hover:bg-[#f8f6fc]"><span>{x.name}</span><StatusBadge s={x.status} /></button></li>)}</ul></Card>
        </div></> : <Spinner />}
      <Sheet open={!!svc} onClose={() => setSel(null)} title={svc?.name ?? ""}>
        {svc && <div className="grid gap-4 text-sm">
          <dl className="grid grid-cols-[150px_1fr] gap-y-2"><dt className="text-muted">Status</dt><dd><StatusBadge s={svc.status} /></dd>
            <dt className="text-muted">Kind</dt><dd>{svc.kind}</dd><dt className="text-muted">Prometheus up</dt><dd>{svc.scrape_up ?? "No data"}</dd>
            <dt className="text-muted">Request rate</dt><dd>{fmtNum(svc.request_rate)} req/s</dd><dt className="text-muted">Error rate</dt><dd>{fmtPct(svc.error_rate)}</dd>
            <dt className="text-muted">p50 / p95</dt><dd>{fmtMs(svc.p50_latency_s)} / {fmtMs(svc.p95_latency_s)}</dd></dl>
          <div><h4 className="mb-1 text-xs text-muted">Health check</h4><pre className="overflow-auto rounded-md bg-surface-2 p-4 font-mono text-xs">{JSON.stringify(svc.health, null, 2)}</pre></div>
          {svc.kind !== "database" && <Link to={`/app/telemetry?tab=logs&service=${svc.id}`} className="text-accent">View logs </Link>}
        </div>}
      </Sheet>
    </>);
}
