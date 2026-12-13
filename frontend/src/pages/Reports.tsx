import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Download, Printer, Search } from "lucide-react";
import { api, qs } from "@/services/api";
import { PageHeader } from "@/components/Layout";
import { Badge, Button, Card, CardBody, CardHeader, Empty, ErrorState, Input, Pager, Select, Spinner, StatusBadge } from "@/components/ui";
import { fmtTime } from "@/lib/utils";

interface Row { id: string; number: number; title: string; severity: string; outcome: string; affected_service: string; created_at: string; resolved_at: string | null }

export function Reports() {
  const [f, setF] = useState({ q: "", outcome: "", page: 1 });
  const q = useQuery({ queryKey: ["reports", f], queryFn: () => api<{ items: Row[]; total: number; page: number; page_size: number }>(`/api/reports${qs({ ...f, page_size: 20 })}`) });
  return (
    <>
      <PageHeader title="Incident reports" subtitle="Persistent records of every incident, including failed, cancelled and inconclusive investigations." />
      <Card className="mb-4 p-3"><div className="flex flex-wrap gap-2"><div className="relative min-w-56 flex-1"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted" />
        <Input className="pl-8" placeholder="Search reports" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value, page: 1 })} /></div>
        <Select value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value, page: 1 })} aria-label="Outcome"><option value="">All outcomes</option>
          {["resolved", "inconclusive", "failed", "cancelled", "recovery_blocked", "recovery_unsuccessful", "awaiting_review"].map((o) => <option key={o} value={o}>{o.replace(/_/g, " ")}</option>)}</Select></div></Card>
      <Card>{q.isLoading ? <Spinner /> : q.isError ? <div className="p-4"><ErrorState error={q.error} /></div> : q.data!.items.length ? <>
        <ul className="divide-y divide-border/60">{q.data!.items.map((r) => (
          <li key={r.id}><Link to={`/app/reports/${r.id}`} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm hover:bg-[#f8f6fc]">
            <span className="w-8 font-mono text-[13px] text-muted">{r.number}</span><span className="flex-1 font-bold">{r.title}</span><StatusBadge s={r.severity} /><StatusBadge s={r.outcome} /><span className="text-xs text-muted">{fmtTime(r.created_at)}</span></Link></li>))}</ul>
        <div className="px-4"><Pager page={q.data!.page} pageSize={q.data!.page_size} total={q.data!.total} onPage={(p) => setF({ ...f, page: p })} /></div></> : <Empty title="No reports match">Every incident gets a report. Try another search or outcome.</Empty>}</Card>
    </>);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export function ReportView() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ["report", id], queryFn: () => api<{ title: string; outcome: string; generated_at: string; content: Any }>(`/api/reports/${id}`) });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <ErrorState error={q.error} />;
  const r = q.data!; const c = r.content;
  return (
    <>
      <PageHeader title={`Report: ${r.title}`} subtitle={`Generated ${fmtTime(r.generated_at)} · final outcome: ${r.outcome.replace(/_/g, " ")}`}
        actions={<><a href={`/api/reports/${id}/export?format=json`}><Button variant="secondary"><Download className="h-4 w-4" />Download JSON</Button></a>
          <Button variant="secondary" onClick={() => window.print()}><Printer className="h-4 w-4" />Print / save as PDF</Button>
          <Link to={`/app/incidents/${id}`}><Button>Open incident</Button></Link></>} />
      <div className="grid gap-5">
        <Card><CardHeader title="Incident" /><CardBody className="grid gap-1 text-sm"><p>{c.incident.description}</p>
          <p className="text-muted">Severity {c.incident.severity} · window {fmtTime(c.incident.window_start)} → {fmtTime(c.incident.window_end)}</p>
          <p className="text-muted">Totals: {c.totals.runs} run(s), {c.totals.api_calls} Gemini call(s), {c.totals.input_tokens}/{c.totals.output_tokens} tokens, {c.totals.investigation_seconds}s, models {c.totals.models.join(", ") || "—"}</p></CardBody></Card>
        {c.investigations.map((inv: Any) => (
          <Card key={inv.run.id}><CardHeader title={`Investigation v${inv.run.version}`} subtitle={`${inv.run.status} · ${inv.run.duration_seconds ?? "—"}s · ${inv.evidence_count} evidence items · ${inv.diagnostics.length} checks`} action={<StatusBadge s={inv.run.status} />} />
            <CardBody className="grid gap-3 text-sm">{inv.run.error && <p className="text-warn">{inv.run.error}</p>}{inv.run.summary && <p>{inv.run.summary}</p>}
              {inv.hypotheses.map((h: Any) => <div key={h.id} className="rounded-lg bg-[#f7f5fb] p-4"><div className="flex flex-wrap items-center gap-2"><b>#{h.rank} {h.component}</b><Badge t="primary">{h.category}</Badge><StatusBadge s={h.validation_status} /></div>
                <p className="mt-1">{h.description}</p><p className="mt-1 text-xs text-muted">Supporting: {h.links.filter((l: Any) => l.relation === "supporting").map((l: Any) => `${l.cited_code}${l.valid ? "" : " (invalid)"}`).join(", ") || "—"} · Contradicting: {h.links.filter((l: Any) => l.relation === "contradicting").map((l: Any) => l.cited_code).join(", ") || "—"}</p>
                <p className="mt-1 text-xs text-muted">Uncertainty: {h.uncertainty}</p></div>)}
              {!!inv.run.missing_information?.length && <p className="text-xs text-muted">Missing information: {inv.run.missing_information.join("; ")}</p>}
              {!!inv.diagnostics.length && <p className="text-xs text-muted">Checks: {inv.diagnostics.map((d: Any) => `${d.tool}(${d.target})=${d.status}`).join(", ")}</p>}
            </CardBody></Card>))}
        <Card><CardHeader title="Human decisions" /><CardBody className="grid gap-1 text-sm">{c.reviews.length ? c.reviews.map((r: Any) => <p key={r.id}>{fmtTime(r.created_at)} — <b>{r.decision}</b> by {r.user_email}{r.corrected_component && ` (→ ${r.corrected_component}/${r.corrected_category})`}{r.comment && ` — “${r.comment}”`}</p>) : <p className="text-muted">No review recorded.</p>}
          {c.recovery_actions.map((a: Any) => <p key={a.id}>Recovery v{a.version}: <b>{a.status}</b> — {a.action}{a.verification && ` · verification ${a.verification.passed ? "passed" : "failed"} at ${fmtTime(a.verified_at)}`}</p>)}</CardBody></Card>
        <Card><CardHeader title="Known limitations" /><CardBody><ul className="list-disc space-y-1 pl-5 text-sm text-muted">{c.known_limitations.map((l: string) => <li key={l}>{l}</li>)}</ul></CardBody></Card>
      </div>
    </>);
}
