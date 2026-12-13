import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Plus, Search } from "lucide-react";
import { api, qs } from "@/services/api";
import { PageHeader } from "@/components/Layout";
import { Button, Card, CardBody, Empty, ErrorState, Field, Input, Pager, Select, Spinner, StatusBadge, Textarea } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthContext";
import type { Incident, Page } from "@/types";
import { fmtTime } from "@/lib/utils";

const STATUSES = ["created", "queued", "investigating", "awaiting_review", "inconclusive", "failed", "cancelled", "diagnosis_confirmed",
  "diagnosis_corrected", "diagnosis_rejected", "recovery_approval_pending", "recovery_approved", "recovery_blocked", "verification_pending", "resolved", "recovery_unsuccessful"];

export function Incidents() {
  const { can } = useAuth();
  const [f, setF] = useState({ q: "", severity: "", status: "", date_from: "", date_to: "", include_benchmark: false, page: 1 });
  const q = useQuery({ queryKey: ["incidents", f], queryFn: () => api<Page<Incident>>(`/api/incidents${qs({ ...f, page_size: 15,
    date_from: f.date_from ? new Date(f.date_from).toISOString() : "", date_to: f.date_to ? new Date(f.date_to).toISOString() : "" })}`), refetchInterval: 10000 });
  const set = (k: string, v: string | boolean) => setF({ ...f, [k]: v, page: 1 });
  return (
    <>
      <PageHeader title="Incidents" subtitle="Incident history, including failed, cancelled and inconclusive investigations."
        actions={can("incident.write") && <Link to="/app/incidents/new"><Button><Plus className="h-4 w-4" />New incident</Button></Link>} />
      <Card className="mb-4 p-3"><div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted" /><Input placeholder="Search title or description" className="pl-8" value={f.q} onChange={(e) => set("q", e.target.value)} /></div>
        <Select value={f.severity} onChange={(e) => set("severity", e.target.value)} aria-label="Severity"><option value="">All severities</option>{["sev1", "sev2", "sev3", "sev4"].map((s) => <option key={s}>{s}</option>)}</Select>
        <Select value={f.status} onChange={(e) => set("status", e.target.value)} aria-label="Status"><option value="">All statuses</option>{STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}</Select>
        <Input type="date" className="w-auto" value={f.date_from} onChange={(e) => set("date_from", e.target.value)} aria-label="From date" />
        <Input type="date" className="w-auto" value={f.date_to} onChange={(e) => set("date_to", e.target.value)} aria-label="To date" />
        <label className="flex items-center gap-2 px-1 text-sm"><input type="checkbox" className="h-4 w-4" checked={f.include_benchmark} onChange={(e) => set("include_benchmark", e.target.checked)} />Show benchmark cases</label>
      </div></Card>
      <Card>
        {q.isLoading && <Spinner />}{q.isError && <div className="p-4"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>}
        {q.data && (q.data.items.length ? <><div className="table-wrap"><table className="w-full text-sm">
          <thead className="text-left text-xs text-muted"><tr>{["No.", "Title", "Severity", "Status", "Created"].map((h) => <th key={h} className="px-4 py-2.5 font-bold">{h}</th>)}</tr></thead>
          <tbody>{q.data.items.map((i) => (
            <tr key={i.id} className="border-b border-border/60 hover:bg-[#f8f6fc]">
              <td className="px-4 py-3 font-mono text-[13px] text-muted">{i.number}</td>
              <td className="px-4 py-3"><Link to={`/app/incidents/${i.id}`} className="font-bold hover:text-accent">{i.title}</Link></td>
              <td className="px-4 py-3"><StatusBadge s={i.severity} /></td>
              <td className="px-4 py-3"><StatusBadge s={i.status} /></td><td className="px-4 py-3 text-muted">{fmtTime(i.created_at)}</td></tr>))}</tbody></table></div>
          <div className="px-4"><Pager page={q.data.page} pageSize={q.data.page_size} total={q.data.total} onPage={(p) => setF({ ...f, page: p })} /></div></>
          : <Empty title="No incidents match these filters">Clear a filter, or widen the dates.</Empty>)}
      </Card>
    </>);
}

/** What the dashboard saw when someone pressed "Investigate this". Observed health only, and editable before sending. */
export interface IncidentPrefill { title: string; description: string }

export function NewIncident() {
  const nav = useNavigate();
  const prefill = (useLocation().state as { prefill?: IncidentPrefill } | null)?.prefill;
  const [f, setF] = useState({ title: prefill?.title ?? "", description: prefill?.description ?? "", severity: "sev2", mode: "relative", relative_minutes: prefill ? 5 : 15, start: "", end: "", observations: "" });
  const m = useMutation({
    mutationFn: async (start: boolean) => {
      const body = { title: f.title, description: f.description, severity: f.severity, observations: f.observations,
        ...(f.mode === "relative" ? { relative_minutes: f.relative_minutes } : { window_start: new Date(f.start).toISOString(), window_end: new Date(f.end).toISOString() }) };
      const inc = await api<Incident>("/api/incidents", { method: "POST", body });
      if (start) await api(`/api/incidents/${inc.id}/investigate`, { method: "POST" });
      return inc;
    },
    onSuccess: (inc) => nav(`/app/incidents/${inc.id}`),
  });
  const submit = (start: boolean) => (e?: FormEvent) => { e?.preventDefault(); m.mutate(start); };
  return (
    <>
      <PageHeader title="Report an incident" subtitle="Describe what engineers or customers observed. TraceIQ investigates the selected time window." />
      <Card className="max-w-3xl"><CardBody>
        <form className="grid gap-4" onSubmit={submit(true)}>
          {prefill && <p className="rounded-md bg-powder px-4 py-3 text-sm">Filled in from what the dashboard is showing right now. Check it, change anything, then start.</p>}
          <Field label="Incident title"><Input required minLength={3} maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Checkout requests failing" /></Field>
          <Field label="Description"><Textarea required minLength={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Checkout requests are failing and customers are unable to complete payments." /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Severity"><Select value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })}>{["sev1", "sev2", "sev3", "sev4"].map((s) => <option key={s}>{s}</option>)}</Select></Field>
          </div>
          <Field label="Investigation window">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <label className="flex items-center gap-2"><input type="radio" checked={f.mode === "relative"} onChange={() => setF({ ...f, mode: "relative" })} />Last</label>
              <Select value={f.relative_minutes} onChange={(e) => setF({ ...f, relative_minutes: Number(e.target.value) })} disabled={f.mode !== "relative"}>
                {[5, 10, 15, 30, 60, 180].map((m) => <option key={m} value={m}>{m} minutes</option>)}</Select>
              <label className="flex items-center gap-2"><input type="radio" checked={f.mode === "absolute"} onChange={() => setF({ ...f, mode: "absolute" })} />Custom</label>
              {f.mode === "absolute" && <><Input type="datetime-local" className="w-auto" required value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} aria-label="Window start" />
                <span>to</span><Input type="datetime-local" className="w-auto" required value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} aria-label="Window end" /></>}
            </div></Field>
          <Field label="Additional observations (optional)"><Textarea value={f.observations} onChange={(e) => setF({ ...f, observations: e.target.value })} /></Field>
          {m.isError && <ErrorState error={m.error} />}
          <div className="flex gap-2"><Button type="submit" loading={m.isPending}>Create and investigate</Button>
            <Button type="button" variant="secondary" onClick={() => submit(false)()} disabled={m.isPending}>Create only</Button></div>
        </form></CardBody></Card>
    </>);
}
