import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { FlaskConical, RotateCcw, Send, Terminal } from "lucide-react";
import { api } from "@/services/api";
import { PageHeader } from "@/components/Layout";
import { Badge, Button, Card, CardBody, CardHeader, ErrorState, Field, Input, Spinner, StatusBadge } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthContext";
import { fmtTime } from "@/lib/utils";

interface Scenario { id: string; name: string; category: string; mode: "lab_api" | "host_script"; description: string; host_command?: string; reset_command?: string }
interface LabStatus { services: Record<string, { reachable: boolean; faults?: Record<string, unknown>; error?: string }>; history: { id: number; action: string; target: string | null; details: Record<string, unknown>; created_at: string }[] }

export function FaultLab() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [count, setCount] = useState(10);
  const sc = useQuery({ queryKey: ["scenarios"], queryFn: () => api<Scenario[]>("/api/lab/scenarios"), enabled: can("lab") });
  const st = useQuery({ queryKey: ["lab-status"], queryFn: () => api<LabStatus>("/api/lab/status"), enabled: can("lab"), refetchInterval: 5000 });
  const inject = useMutation({ mutationFn: (id: string) => api<{ executed: boolean; success?: boolean; requires_host_command?: string; message?: string }>("/api/lab/inject", { method: "POST", body: { scenario_id: id } }), onSettled: () => qc.invalidateQueries({ queryKey: ["lab-status"] }) });
  const reset = useMutation({ mutationFn: () => api("/api/lab/reset", { method: "POST" }), onSettled: () => qc.invalidateQueries({ queryKey: ["lab-status"] }) });
  const traffic = useMutation({ mutationFn: (decline: boolean) => api<{ requested: number; succeeded: number; failed: number; p50_ms: number | null; samples: { http: number | null; status: string | null; ms: number }[] }>("/api/lab/traffic", { method: "POST", body: { count, decline_card: decline } }), onSettled: () => qc.invalidateQueries({ queryKey: ["lab-status"] }) });
  if (!can("lab")) return <ErrorState error={new Error("The Fault Lab is restricted to administrators.")} />;
  const active = Object.entries(st.data?.services ?? {}).filter(([, v]) => v.faults && Object.entries(v.faults).some(([, x]) => x && x !== 0));
  return (
    <>
      <PageHeader title="Fault injection lab" subtitle="Isolated ShopIQ test environment. Only predefined, reversible scenarios. Scenario labels are never sent to the investigation engine."
        actions={<Button variant="danger" onClick={() => reset.mutate()} loading={reset.isPending}><RotateCcw className="h-4 w-4" />Emergency reset (app-level faults)</Button>} />
      {reset.data !== undefined && <p className="mb-4 text-xs text-muted">Reset recorded as an administrative intervention (not incident recovery). Stopped containers need the host command <code>./fault-lab/scripts/fault.sh reset</code>.</p>}
      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2"><CardHeader title="Scenarios" subtitle="'Lab API' scenarios run from here; 'host command' scenarios stop real containers and must be run by an operator in a terminal" />
          {sc.isLoading ? <Spinner /> : sc.isError ? <ErrorState error={sc.error} /> : <ul className="divide-y divide-border">{sc.data!.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
              <Badge t="primary">{s.id}</Badge><div className="min-w-56 flex-1"><div className="font-medium">{s.name}</div><div className="text-xs text-muted">{s.description}</div></div>
              <Badge t="muted">{s.category}</Badge>
              {s.mode === "lab_api" ? <Button size="sm" onClick={() => inject.mutate(s.id)} loading={inject.isPending && inject.variables === s.id}><FlaskConical className="h-3.5 w-3.5" />Inject</Button>
                : <code className="flex items-center gap-1.5 rounded bg-bg px-2 py-1 text-xs"><Terminal className="h-3.5 w-3.5" />{s.host_command}</code>}
            </li>))}</ul>}
          {inject.data && <div className="border-t border-border p-4 text-sm">{inject.data.executed ? <span className={inject.data.success ? "text-ok" : "text-bad"}>Injection {inject.data.success ? "applied" : "FAILED"} ({inject.variables})</span> : <span className="text-warn">{inject.data.message} {inject.data.requires_host_command}</span>}</div>}
          {inject.isError && <div className="p-4"><ErrorState error={inject.error} /></div>}
        </Card>
        <div className="grid h-fit gap-6">
          <Card><CardHeader title="Current lab state" subtitle="Live fault switches reported by each service" />
            <CardBody className="grid gap-2 text-sm">{st.data ? Object.entries(st.data.services).map(([k, v]) => (
              <div key={k}><div className="flex items-center justify-between"><span>{k}</span><StatusBadge s={v.reachable ? "reachable" : "unavailable"} /></div>
                {v.faults && <div className="mt-1 flex flex-wrap gap-1">{Object.entries(v.faults).filter(([, x]) => x && x !== 0).map(([f, x]) => <Badge key={f} t="bad">{f}: {String(x)}</Badge>)}</div>}</div>))
              : <Spinner />}{st.data && !active.length && <p className="text-xs text-ok">No app-level faults active.</p>}</CardBody></Card>
          <Card><CardHeader title="Test traffic" subtitle="Real checkout requests through the gateway with synthetic data" />
            <CardBody className="grid gap-3 text-sm"><Field label="Requests"><Input type="number" min={1} max={100} value={count} onChange={(e) => setCount(Math.min(100, Math.max(1, Number(e.target.value))))} /></Field>
              <div className="flex gap-2"><Button onClick={() => traffic.mutate(false)} loading={traffic.isPending}><Send className="h-4 w-4" />Send checkouts</Button>
                <Button variant="secondary" onClick={() => traffic.mutate(true)} disabled={traffic.isPending}>Declined cards</Button></div>
              {traffic.data && <p>{traffic.data.succeeded}/{traffic.data.requested} paid · {traffic.data.failed} not paid · p50 {traffic.data.p50_ms ?? "—"} ms</p>}
              {traffic.isError && <ErrorState error={traffic.error} />}</CardBody></Card>
        </div>
      </div>
      <Card className="mt-6"><CardHeader title="Fault execution history" />
        {st.data?.history.length ? <table className="w-full text-sm"><tbody>{st.data.history.map((h) => (
          <tr key={h.id} className="border-b border-border/60"><td className="px-5 py-2 text-xs text-muted">{fmtTime(h.created_at)}</td><td className="px-5 py-2">{h.action}</td><td className="px-5 py-2">{h.target}</td>
            <td className="px-5 py-2 font-mono text-xs text-muted">{JSON.stringify(h.details)}</td></tr>))}</tbody></table> : <CardBody className="text-sm text-muted">No lab operations yet.</CardBody>}</Card>
    </>);
}
