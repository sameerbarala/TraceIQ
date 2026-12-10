import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Circle, CircleDot, Clock, Cpu, FileText, Loader2, Play, RotateCcw, ShieldAlert, Square, XCircle } from "lucide-react";
import { api } from "@/services/api";
import { PageHeader } from "@/components/Layout";
import { Badge, Button, Card, CardBody, CardHeader, Empty, ErrorState, Field, Select, Spinner, StatusBadge, Tabs, Textarea } from "@/components/ui";
import { DependencyGraph } from "@/components/DependencyGraph";
import { EvidenceSheet } from "@/features/EvidenceSheet";
import { useAuth } from "@/features/auth/AuthContext";
import type { Hypothesis, IncidentDetail, Recovery, RunResults, ServiceStatus } from "@/types";
import { CATEGORIES, COMPONENTS } from "@/types";
import { cn, fmtTime, titleCase } from "@/lib/utils";

const STAGES = ["incident_accepted", "collecting_telemetry", "filtering_redacting", "correlating_events", "analyzing_dependencies",
  "read_only_checks", "communicating_with_gemini", "generating_hypotheses", "validating_evidence", "collecting_additional_evidence", "preparing_results", "awaiting_review"];
const LABEL: Record<string, string> = { incident_accepted: "Incident accepted", collecting_telemetry: "Collecting telemetry", filtering_redacting: "Filtering and redacting",
  correlating_events: "Correlating related events", analyzing_dependencies: "Analyzing dependencies (DER)", read_only_checks: "Read-only checks",
  communicating_with_gemini: "Communicating with Gemini", generating_hypotheses: "Generating hypotheses", validating_evidence: "Validating evidence",
  collecting_additional_evidence: "Collecting additional evidence", preparing_results: "Preparing results", awaiting_review: "Awaiting engineer review" };

export function IncidentPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { can } = useAuth();
  const [runId, setRunId] = useState<string | null>(null);
  const inc = useQuery({ queryKey: ["incident", id], queryFn: () => api<IncidentDetail>(`/api/incidents/${id}`),
    refetchInterval: (q) => (["queued", "investigating", "verification_pending"].includes(q.state.data?.incident.status ?? "") ? 2000 : 15000) });
  const latest = inc.data?.runs[0];
  const selected = runId ?? latest?.id ?? null;
  const active = !!latest && ["queued", "running"].includes(latest.status) && selected === latest.id;
  const res = useQuery({ queryKey: ["run", selected], queryFn: () => api<RunResults>(`/api/investigations/${selected}`), enabled: !!selected,
    refetchInterval: active ? 1500 : false });
  useEffect(() => { if (latest && !active) qc.invalidateQueries({ queryKey: ["run", latest.id] }); }, [latest?.status]); // eslint-disable-line
  const start = useMutation({ mutationFn: () => api(`/api/incidents/${id}/investigate`, { method: "POST" }), onSuccess: () => { setRunId(null); qc.invalidateQueries({ queryKey: ["incident", id] }); } });
  const cancel = useMutation({ mutationFn: (rid: string) => api(`/api/investigations/${rid}/cancel`, { method: "POST" }), onSuccess: () => qc.invalidateQueries() });
  const retry = useMutation({ mutationFn: (rid: string) => api(`/api/investigations/${rid}/retry`, { method: "POST" }), onSuccess: () => { setRunId(null); qc.invalidateQueries(); } });

  if (inc.isLoading) return <Spinner />;
  if (inc.isError) return <ErrorState error={inc.error} onRetry={() => inc.refetch()} />;
  const d = inc.data!;
  const i = d.incident;
  const run = res.data?.run;
  return (
    <>
      <PageHeader title={`#${i.number} ${i.title}`} subtitle={`${i.affected_service} · window ${fmtTime(i.window_start)} → ${fmtTime(i.window_end)}`}
        actions={<>
          <StatusBadge s={i.severity} /><StatusBadge s={i.status} />
          <Link to={`/app/reports/${i.id}`}><Button variant="secondary"><FileText className="h-4 w-4" />Report</Button></Link>
          {can("investigate") && !active && <Button onClick={() => start.mutate()} loading={start.isPending}><Play className="h-4 w-4" />{d.runs.length ? "Investigate again" : "Start investigation"}</Button>}
        </>} />
      {start.isError && <div className="mb-4"><ErrorState error={start.error} /></div>}
      <Card className="mb-6"><CardBody className="grid gap-2 text-sm"><p>{i.description}</p>{i.observations && <p className="text-muted">Observations: {i.observations}</p>}</CardBody></Card>

      {d.runs.length > 1 && <div className="mb-4 flex flex-wrap items-center gap-2 text-sm"><span className="text-muted">Investigation runs:</span>
        {d.runs.map((r) => <button key={r.id} onClick={() => setRunId(r.id)} className={cn("cursor-pointer rounded-md border px-2.5 py-1 text-xs", r.id === selected ? "border-primary bg-primary/15" : "border-border text-muted hover:text-fg")}>
          v{r.version} · {r.status}</button>)}</div>}

      {!d.runs.length && <Card><Empty title="Not investigated yet">{can("investigate") ? "Start an investigation to collect telemetry and generate hypotheses." : "An engineer can start an investigation."}</Empty></Card>}
      {run && <>
        <div className="grid gap-6 xl:grid-cols-[320px_1fr]">
          <Progress run={run} onCancel={can("investigate") && ["queued", "running"].includes(run.status) ? () => cancel.mutate(run.id) : undefined}
            onRetry={can("investigate") && ["failed", "inconclusive", "cancelled"].includes(run.status) && run.id === latest?.id ? () => retry.mutate(run.id) : undefined} busy={cancel.isPending || retry.isPending} />
          <div className="min-w-0">{["queued", "running"].includes(run.status)
            ? <Card><CardBody className="flex items-center gap-3 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" />Investigation in progress — {LABEL[run.stage] ?? run.stage}. Results appear here when finished.</CardBody></Card>
            : <Results data={res.data!} incident={d} />}</div>
        </div>
      </>}
      {res.isError && <ErrorState error={res.error} />}
    </>);
}

function Progress({ run, onCancel, onRetry, busy }: { run: RunResults["run"]; onCancel?: () => void; onRetry?: () => void; busy: boolean }) {
  const reached = new Map(run.stage_log.map((s) => [s.stage, s]));
  const running = ["queued", "running"].includes(run.status);
  return (
    <Card className="h-fit"><CardHeader title="Investigation progress" subtitle={`run v${run.version} · ${run.status}`} />
      <CardBody>
        <ol className="grid gap-2.5 text-sm">{STAGES.map((s) => {
          const e = reached.get(s);
          const current = running && run.stage === s;
          const skipped = !e && !running;
          return (
            <li key={s} className="flex gap-2.5">
              {current ? <Loader2 className="mt-0.5 h-4 w-4 animate-spin text-accent" /> : e ? <CheckCircle2 className="mt-0.5 h-4 w-4 text-ok" /> : <Circle className={cn("mt-0.5 h-4 w-4", skipped ? "text-border" : "text-muted")} />}
              <div className={cn(!e && "text-muted", skipped && "opacity-50")}>{LABEL[s]}{e?.detail && <div className="text-xs text-muted">{e.detail}</div>}
                {e && <div className="text-[10px] text-muted">{new Date(e.at).toLocaleTimeString()}</div>}</div>
            </li>);
        })}</ol>
        {run.error && <div className={cn("mt-4 rounded-md border p-3 text-xs", run.status === "failed" ? "border-bad/40 bg-bad/10" : "border-warn/40 bg-warn/10")}>
          <div className="mb-1 flex items-center gap-1.5 font-medium"><AlertTriangle className="h-3.5 w-3.5" />{titleCase(run.status)}</div>{run.error}</div>}
        <div className="mt-4 flex gap-2">
          {onCancel && <Button size="sm" variant="danger" onClick={onCancel} loading={busy}><Square className="h-3.5 w-3.5" />Cancel</Button>}
          {onRetry && <Button size="sm" variant="secondary" onClick={onRetry} loading={busy}><RotateCcw className="h-3.5 w-3.5" />Retry</Button>}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2 border-t border-border pt-3 text-xs text-muted">
          <span>Duration</span><span className="text-fg">{run.duration_seconds != null ? `${run.duration_seconds}s` : "—"}</span>
          <span>Model</span><span className="text-fg break-all">{run.model ?? "—"}</span>
          <span>Gemini calls</span><span className="text-fg">{run.api_calls}</span>
          <span>Tokens in / out</span><span className="text-fg">{run.input_tokens} / {run.output_tokens}</span>
          <span>Est. cost</span><span className="text-fg">{run.estimated_cost_usd != null ? `$${run.estimated_cost_usd.toFixed(5)}` : "unavailable (pricing not configured)"}</span>
          <span>Rounds</span><span className="text-fg">{run.rounds}</span>
        </div>
        <div className="mt-3 border-t border-border pt-3"><div className="mb-1.5 text-xs text-muted">Telemetry sources</div>
          {Object.entries(run.source_status ?? {}).map(([k, v]) => <div key={k} className="flex items-center justify-between py-0.5 text-xs"><span className="capitalize">{k}</span><StatusBadge s={v.status} /></div>)}
          {!Object.keys(run.source_status ?? {}).length && <span className="text-xs text-muted">not collected yet</span>}</div>
      </CardBody></Card>);
}

const VALIDATION_HELP: Record<string, string> = {
  supported: "Valid references, abnormal evidence on or next to the component, no ignored contradictions.",
  partially_supported: "Some valid supporting evidence, but gaps or contradictions remain.", contradicted: "Significant evidence contradicts this hypothesis.",
  unverified: "References exist but do not show abnormal behaviour of this component.", insufficient_evidence: "No valid supporting evidence was cited." };

function Results({ data, incident }: { data: RunResults; incident: IncidentDetail }) {
  const [tab, setTab] = useState<"hyp" | "evidence" | "diag" | "graph">("hyp");
  const [ev, setEv] = useState<string | null>(null);
  const byCode = useMemo(() => new Map(data.evidence.map((e) => [e.code, e])), [data.evidence]);
  const openCode = (code: string) => { const e = byCode.get(code.trim().toUpperCase()); if (e) setEv(e.id); };
  const top = data.hypotheses[0];
  return (
    <div className="grid gap-6">
      {data.run.summary && <Card><CardHeader title="Investigation summary" subtitle="Generated by Gemini; probable, not confirmed until reviewed" />
        <CardBody className="grid gap-2 text-sm"><p>{data.run.summary}</p>{data.run.overall_uncertainty && <p className="text-muted"><span className="font-medium text-warn">Remaining uncertainty: </span>{data.run.overall_uncertainty}</p>}
          {!!data.run.missing_information.length && <div className="text-muted"><span className="font-medium">Missing information: </span>{data.run.missing_information.join("; ")}</div>}</CardBody></Card>}
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "hyp", label: `Hypotheses (${data.hypotheses.length})` }, { id: "evidence", label: `Evidence (${data.evidence.length})` },
        { id: "diag", label: `Diagnostic checks (${data.diagnostics.length})` }, { id: "graph", label: "Dependency graph" }]} />
      {tab === "hyp" && (data.hypotheses.length ? <div className="grid gap-4">{data.hypotheses.map((h) => <HypCard key={h.id} h={h} onCode={openCode} />)}</div>
        : <Card><Empty title="No hypotheses" icon={<ShieldAlert className="h-8 w-8" />}>{data.run.error ?? "The investigation did not produce hypotheses."}</Empty></Card>)}
      {tab === "evidence" && <Card><div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-xs text-muted"><tr className="border-b border-border">
        {["ID", "Type", "Service", "Time", "DER", "Summary"].map((x) => <th key={x} className="px-4 py-2 font-medium">{x}</th>)}</tr></thead>
        <tbody>{data.evidence.map((e) => <tr key={e.id} className="cursor-pointer border-b border-border/50 hover:bg-surface-2" onClick={() => setEv(e.id)}>
          <td className="px-4 py-2 font-mono text-accent">{e.code}</td><td className="px-4 py-2"><Badge t="info">{e.type}</Badge></td><td className="px-4 py-2 text-muted">{e.service ?? "—"}</td>
          <td className="px-4 py-2 text-xs text-muted">{e.timestamp ? new Date(e.timestamp).toLocaleTimeString() : "—"}</td><td className="px-4 py-2 tabular-nums">{e.der_score.toFixed(2)}</td>
          <td className="max-w-xl truncate px-4 py-2">{e.summary}</td></tr>)}</tbody></table></div></Card>}
      {tab === "diag" && <Card>{data.diagnostics.length ? <ul className="divide-y divide-border">{data.diagnostics.map((d) => (
        <li key={d.id} className="grid gap-1 px-5 py-3 text-sm"><div className="flex flex-wrap items-center gap-2"><Cpu className="h-4 w-4 text-muted" /><span className="font-medium">{d.tool}</span><span className="text-muted">→ {d.target}</span>
          <StatusBadge s={d.status} /><Badge t="muted">by {d.requested_by}</Badge><span className="text-xs text-muted">{d.duration_ms} ms</span>
          {d.evidence_code && <button className="cursor-pointer font-mono text-xs text-accent" onClick={() => openCode(d.evidence_code!)}>{d.evidence_code}</button>}</div>
          <pre className="max-h-40 overflow-auto rounded bg-bg p-2 text-xs text-muted">{JSON.stringify(d.result, null, 1)}</pre></li>))}</ul> : <Empty title="No diagnostic checks were run" />}</Card>}
      {tab === "graph" && <GraphForRun suspect={top?.component} />}
      {incident.runs[0]?.id === data.run.id && <ReviewPanel data={data} incident={incident} />}
      <RecoveryPanel incident={incident} />
      <EvidenceSheet id={ev} onClose={() => setEv(null)} />
    </div>);
}

function HypCard({ h, onCode }: { h: Hypothesis; onCode: (c: string) => void }) {
  const sup = h.links.filter((l) => l.relation === "supporting");
  const con = h.links.filter((l) => l.relation === "contradicting");
  const Ref = ({ l }: { l: (typeof h.links)[number] }) => (
    <button onClick={() => onCode(l.cited_code)} disabled={!l.evidence_id} title={l.check_notes}
      className={cn("cursor-pointer rounded border px-1.5 py-0.5 font-mono text-xs disabled:cursor-not-allowed", l.valid ? "border-accent/40 text-accent hover:bg-accent/10" : "border-bad/40 text-bad line-through")}>{l.cited_code}</button>);
  return (
    <Card className={cn(h.rank === 1 && "border-primary/50")}>
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary/20 text-xs font-semibold">{h.rank}</span>
        <span className="font-semibold">{h.component}</span><Badge t="primary">{h.category.replace(/_/g, " ")}</Badge>
        <span title={VALIDATION_HELP[h.validation_status]}><StatusBadge s={h.validation_status} /></span>
        {h.model_confidence && <Badge t="muted">model self-rated: {h.model_confidence} (uncalibrated)</Badge>}
        <Badge t="warn">probable</Badge>
      </div>
      <CardBody className="grid gap-3 text-sm">
        <p className="font-medium">{h.description}</p><p className="text-muted">{h.reasoning}</p>
        <div className="flex flex-wrap items-center gap-1.5"><span className="text-xs text-muted">Supporting:</span>{sup.length ? sup.map((l) => <Ref key={l.cited_code + "s"} l={l} />) : <span className="text-xs text-muted">none</span>}</div>
        <div className="flex flex-wrap items-center gap-1.5"><span className="text-xs text-muted">Contradicting:</span>{con.length ? con.map((l) => <Ref key={l.cited_code + "c"} l={l} />) : <span className="text-xs text-muted">none cited</span>}</div>
        {!!h.validation_details.invalid_references?.length && <p className="text-xs text-bad">Invalid references: {h.validation_details.invalid_references.join(", ")}</p>}
        {!!h.validation_details.ignored_contradictions?.length && <p className="text-xs text-warn">Contradicting evidence not acknowledged by the model: {h.validation_details.ignored_contradictions.map((c) => <button key={c} className="ml-1 cursor-pointer font-mono text-accent" onClick={() => onCode(c)}>{c}</button>)}</p>}
        <p className="text-xs text-muted"><span className="font-medium text-warn">Uncertainty: </span>{h.uncertainty}</p>
        {!!h.missing_information.length && <p className="text-xs text-muted">Missing: {h.missing_information.join("; ")}</p>}
        {h.suggested_check && <p className="text-xs text-muted">Suggested read-only check: <span className="font-mono">{h.suggested_check}</span></p>}
      </CardBody></Card>);
}

function GraphForRun({ suspect }: { suspect?: string }) {
  const s = useQuery({ queryKey: ["svc-health"], queryFn: () => api<{ services: ServiceStatus[] }>("/api/services/health") });
  const deps = useQuery({ queryKey: ["deps"], queryFn: () => api<{ configured: { source: string; target: string }[]; observed: { source: string; target: string; calls: number }[] }>("/api/dependencies") });
  if (!s.data || !deps.data) return <Spinner />;
  const affected = ["api-gateway", "order-service", "payment-service"].filter((x) => x !== suspect);
  return <Card><CardHeader title="Dependency graph (current state)" subtitle="Red outline = rank-1 suspected component; other callers are potentially affected" />
    <CardBody><DependencyGraph services={s.data.services} edges={deps.data.configured} observed={deps.data.observed} suspect={suspect} affected={affected} height={320} /></CardBody></Card>;
}

function ReviewPanel({ data, incident }: { data: RunResults; incident: IncidentDetail }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [f, setF] = useState({ decision: "confirm", hypothesis_id: data.hypotheses[0]?.id ?? "", corrected_component: "postgresql", corrected_category: "unavailable", comment: "", reinvestigate: false });
  const m = useMutation({ mutationFn: () => api("/api/incidents/" + incident.incident.id + "/review", { method: "POST", body: {
      decision: f.decision, comment: f.comment, reinvestigate: f.reinvestigate, hypothesis_id: f.decision === "confirm" ? f.hypothesis_id : f.hypothesis_id || null,
      ...(f.decision === "correct" ? { corrected_component: f.corrected_component, corrected_category: f.corrected_category } : {}) } }),
    onSuccess: () => qc.invalidateQueries() });
  const st = incident.incident.status;
  const reviewable = ["awaiting_review", "inconclusive"].includes(st);
  return (
    <Card><CardHeader title="Engineer review" subtitle="Confirm, correct or reject the diagnosis. Recovery approval is a separate later step." />
      <CardBody className="grid gap-4 text-sm">
        {incident.reviews.length > 0 && <ul className="grid gap-1.5">{incident.reviews.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2 text-xs"><StatusBadge s={r.decision === "confirm" ? "approved" : r.decision === "reject" ? "blocked" : "pending"} />
            <span>{r.decision}{r.corrected_component && ` → ${r.corrected_component} / ${r.corrected_category}`}</span><span className="text-muted">by {r.user_email} · {fmtTime(r.created_at)}</span>{r.comment && <span className="text-muted">“{r.comment}”</span>}</li>))}</ul>}
        {!can("review") && <p className="text-muted">Your role can view but not review diagnoses.</p>}
        {can("review") && !reviewable && <p className="text-muted">No review pending (incident is {st.replace(/_/g, " ")}).</p>}
        {can("review") && reviewable && <>
          <div className="flex flex-wrap gap-2">{[["confirm", "Confirm", CheckCircle2], ["correct", "Correct", CircleDot], ["reject", "Reject", XCircle], ["stop", "Stop investigation", Square]].map(([v, l, I]) => {
            const Icon = I as typeof CheckCircle2;
            const disabled = v === "confirm" && (st !== "awaiting_review" || !data.hypotheses.length);
            return <Button key={v as string} variant={f.decision === v ? "default" : "secondary"} size="sm" disabled={disabled} onClick={() => setF({ ...f, decision: v as string })}><Icon className="h-4 w-4" />{l as string}</Button>; })}</div>
          {f.decision === "confirm" && <Field label="Hypothesis being confirmed"><Select value={f.hypothesis_id} onChange={(e) => setF({ ...f, hypothesis_id: e.target.value })}>
            {data.hypotheses.map((h) => <option key={h.id} value={h.id}>#{h.rank} {h.component} — {h.category}</option>)}</Select></Field>}
          {f.decision === "correct" && <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Actual component"><Select value={f.corrected_component} onChange={(e) => setF({ ...f, corrected_component: e.target.value })}>{COMPONENTS.map((c) => <option key={c}>{c}</option>)}</Select></Field>
            <Field label="Actual cause category"><Select value={f.corrected_category} onChange={(e) => setF({ ...f, corrected_category: e.target.value })}>{CATEGORIES.map((c) => <option key={c} value={c}>{c.replace(/_/g, " ")}</option>)}</Select></Field></div>}
          {["correct", "reject"].includes(f.decision) && <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={f.reinvestigate} onChange={(e) => setF({ ...f, reinvestigate: e.target.checked })} />Start a bounded re-investigation with my feedback</label>}
          <Field label="Comment"><Textarea value={f.comment} onChange={(e) => setF({ ...f, comment: e.target.value })} maxLength={2000} /></Field>
          {m.isError && <ErrorState error={m.error} />}
          <div><Button onClick={() => m.mutate()} loading={m.isPending}>Submit decision</Button></div></>}
      </CardBody></Card>);
}

function RecoveryPanel({ incident }: { incident: IncidentDetail }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const ra: Recovery | undefined = [...incident.recovery].reverse().find((r) => r.status !== "superseded");
  const [comment, setComment] = useState("");
  const decide = useMutation({ mutationFn: (approve: boolean) => api(`/api/recovery/${ra!.id}/${approve ? "approve" : "reject"}`, { method: "POST", body: { recommendation_hash: ra!.recommendation_hash, comment } }), onSuccess: () => qc.invalidateQueries() });
  const perform = useMutation({ mutationFn: () => api<{ success: boolean; operation: string }>(`/api/recovery/${ra!.id}/perform`, { method: "POST" }), onSuccess: () => qc.invalidateQueries() });
  const verify = useMutation({ mutationFn: () => api<{ verification: { passed: boolean } }>(`/api/recovery/${ra!.id}/verify`, { method: "POST" }), onSuccess: () => qc.invalidateQueries() });
  if (!ra) return null;
  const v = ra.verification as null | { passed: boolean; checks: Record<string, boolean>; test_traffic: { requested: number; succeeded: number }; finished_at: string };
  return (
    <Card className="border-accent/30"><CardHeader title={`Recovery recommendation v${ra.version}`} subtitle="Approval records authorization only. A human performs the action; TraceIQ then verifies with fresh checks." action={<StatusBadge s={ra.status} />} />
      <CardBody className="grid gap-4 text-sm">
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[160px_1fr]">
          <dt className="text-muted">Affected component</dt><dd>{ra.component} <span className="text-muted">({ra.category.replace(/_/g, " ")})</span></dd>
          <dt className="text-muted">Recommended action</dt><dd className="font-medium">{ra.action}</dd>
          <dt className="text-muted">Reason</dt><dd>{ra.reason}</dd>
          <dt className="text-muted">Supporting evidence</dt><dd className="font-mono text-xs">{ra.supporting_evidence.join(", ") || "—"}</dd>
          <dt className="text-muted">Expected outcome</dt><dd>{ra.expected_outcome}</dd>
          <dt className="text-muted">Potential risks</dt><dd className="text-warn">{ra.risks}</dd>
          <dt className="text-muted">Operator instructions</dt><dd className="font-mono text-xs">{ra.operator_instructions}</dd>
          <dt className="text-muted">Human approval</dt><dd>Required. {ra.decided_at && <>Decided {fmtTime(ra.decided_at)}{ra.decision_comment && ` — “${ra.decision_comment}”`}</>}</dd>
        </dl>
        {ra.status === "pending" && can("recovery.decide") && <div className="grid gap-3 rounded-lg border border-border p-4">
          <Field label="Decision comment"><Textarea value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
          {decide.isError && <ErrorState error={decide.error} />}
          <div className="flex gap-2"><Button variant="success" onClick={() => decide.mutate(true)} loading={decide.isPending}>Approve recovery</Button>
            <Button variant="danger" onClick={() => decide.mutate(false)} loading={decide.isPending}>Block recovery</Button></div></div>}
        {["approved", "verification_failed"].includes(ra.status) && can("recovery.decide") && <div className="grid gap-3 rounded-lg border border-border p-4">
          <p className="text-muted">Step 1 — an authorized operator performs the approved action{ra.lab_operation ? " (lab operation below)" : ` on the host: ${ra.operator_instructions}`}. Step 2 — verify with fresh telemetry and test checkouts.</p>
          {perform.data && <p className={perform.data.success ? "text-ok" : "text-bad"}>Operation {perform.data.operation}: {perform.data.success ? "applied" : "failed"}</p>}
          {(perform.isError || verify.isError) && <ErrorState error={perform.error ?? verify.error} />}
          <div className="flex flex-wrap gap-2">{ra.lab_operation && <Button variant="secondary" onClick={() => perform.mutate()} loading={perform.isPending}>Perform approved lab recovery</Button>}
            <Button onClick={() => verify.mutate()} loading={verify.isPending}><Clock className="h-4 w-4" />Verify recovery now</Button></div></div>}
        {v && <div className={cn("rounded-lg border p-4", v.passed ? "border-ok/40 bg-ok/5" : "border-bad/40 bg-bad/5")}>
          <p className="font-medium">{v.passed ? "Recovery verified" : "Verification failed"} · {fmtTime(v.finished_at)}</p>
          <ul className="mt-2 grid gap-1 text-xs">{Object.entries(v.checks).map(([k, ok]) => <li key={k} className="flex items-center gap-2">{ok ? <CheckCircle2 className="h-3.5 w-3.5 text-ok" /> : <XCircle className="h-3.5 w-3.5 text-bad" />}{k.replace(/_/g, " ")}</li>)}</ul>
          <p className="mt-2 text-xs text-muted">Test checkouts: {v.test_traffic.succeeded}/{v.test_traffic.requested} succeeded</p></div>}
      </CardBody></Card>);
}
