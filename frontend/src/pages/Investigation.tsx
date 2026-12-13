import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CheckCircle2, CircleDot, CircleHelp, Clock, Cpu, Eye, FileText, Play, RotateCcw, ShieldCheck, Square, TriangleAlert, UserCheck, XCircle, type LucideIcon } from "lucide-react";
import { api } from "@/services/api";
import { PageHeader } from "@/components/Layout";
import { Badge, Button, Card, CardBody, CardHeader, Empty, ErrorState, Field, Select, Spinner, StatusBadge, Tabs, Textarea, TraceLoader } from "@/components/ui";
import { DependencyGraph } from "@/components/DependencyGraph";
import { CaseProgress, Confidence, EvidenceList, ServicePath, citationCount, duration, pathFor, rankEvidence, serviceName, words } from "@/features/CaseParts";
import { EvidenceSheet } from "@/features/EvidenceSheet";
import { useAuth } from "@/features/auth/AuthContext";
import type { Hypothesis, Incident, IncidentDetail, Recovery, Run, RunResults, ServiceStatus } from "@/types";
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
  const running = !!run && ["queued", "running"].includes(run.status);
  return (
    <>
      <PageHeader title={`#${i.number} ${i.title}`} subtitle={`Seen at ${serviceName(i.affected_service)}, between ${fmtTime(i.window_start)} and ${fmtTime(i.window_end)}`}
        actions={<>
          <Link to={`/app/reports/${i.id}`}><Button variant="secondary"><FileText className="h-4 w-4" />Report</Button></Link>
          {can("investigate") && !active && <Button variant={d.runs.length ? "secondary" : "default"} onClick={() => start.mutate()} loading={start.isPending}><Play className="h-4 w-4" />{d.runs.length ? "Investigate again" : "Start investigation"}</Button>}
        </>} />
      {start.isError && <div className="mb-4"><ErrorState error={start.error} /></div>}
      <CaseSummary i={i} run={run} top={running ? undefined : res.data?.hypotheses?.[0]} />

      {d.runs.length > 1 && <div className="mt-5 flex flex-wrap items-center gap-2 text-sm"><span className="text-muted">Investigation runs</span>
        {d.runs.map((r) => <button key={r.id} onClick={() => setRunId(r.id)} aria-pressed={r.id === selected} className={cn("cursor-pointer rounded-md border px-3 py-1.5 text-[13px] font-bold", r.id === selected ? "border-brand bg-lavender text-[#554b92]" : "border-border bg-surface text-muted hover:border-brand")}>
          v{r.version} · {r.status}</button>)}</div>}

      {!d.runs.length && <Card className="mt-5"><Empty title="Not investigated yet">{can("investigate") ? "Start an investigation to collect telemetry and generate hypotheses." : "An engineer can start an investigation."}</Empty></Card>}
      {run && <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1fr)_310px]">
        <div className="min-w-0">{running
          ? <Card className="flex min-h-80 flex-col items-center justify-center gap-4 p-8 text-center" role="status"><TraceLoader className="h-12 w-[200px]" />
            <p className="text-xl font-extrabold tracking-tight">{LABEL[run.stage] ?? run.stage}</p><p className="max-w-sm text-sm text-muted">TraceIQ is following the failure through the services. Results appear here when it finishes.</p></Card>
          : <Results data={res.data!} incident={d} />}</div>
        <div className={cn(running && "max-xl:order-first")}><Progress run={run} onCancel={can("investigate") && running ? () => cancel.mutate(run.id) : undefined}
          onRetry={can("investigate") && ["failed", "inconclusive", "cancelled"].includes(run.status) && run.id === latest?.id ? () => retry.mutate(run.id) : undefined} busy={cancel.isPending || retry.isPending} /></div>
      </div>}
      {res.isError && <div className="mt-5"><ErrorState error={res.error} /></div>}
    </>);
}

const Fact = ({ label, children, note }: { label: string; children: React.ReactNode; note?: string }) => (
  <div><dt className="text-[13px] text-ink-2">{label}</dt><dd className="mt-0.5 text-[19px] font-extrabold leading-tight tracking-tight">{children}</dd>{note && <dd className="text-xs text-ink-2 first-letter:uppercase">{note}</dd>}</div>);

/** The case at a glance. An inconclusive case gets its own calm panel: it is an honest answer, not an error. */
function CaseSummary({ i, run, top }: { i: Incident; run?: Run; top?: Hypothesis }) {
  const open = run?.status === "inconclusive" || i.status === "inconclusive";
  const cites = citationCount(top);
  const end = i.resolved_at ? Date.parse(i.resolved_at) : Date.now();
  return (
    <section className={cn("grid overflow-hidden rounded-2xl lg:grid-cols-[minmax(0,1fr)_290px]", open ? "bg-review-soft" : i.status === "resolved" ? "bg-sage" : "bg-lavender")} aria-label="Case summary">
      <div className="flex flex-col p-6 md:p-8">
        <div className="mb-4 flex flex-wrap items-center gap-2"><StatusBadge s={i.severity} /><StatusBadge s={i.status} /></div>
        {open && <div className="mb-4 flex gap-3"><CircleHelp className="mt-0.5 h-6 w-6 shrink-0 text-review" aria-hidden /><div><h2 className="text-xl font-extrabold tracking-tight">{top ? "The evidence does not settle on one cause" : "No diagnosis this time"}</h2>
          <p className="mt-1 text-[15px] text-ink-2">{top ? "TraceIQ stopped here instead of guessing. A person can review what it found or investigate again."
            : run?.error?.startsWith("gemini_") ? "Gemini did not return a usable answer, so TraceIQ names no cause. The collected evidence is kept below, and you can retry." : "TraceIQ names no cause without enough evidence. What it collected is kept below."}</p></div></div>}
        <p className="max-w-3xl text-[15px] leading-relaxed">{i.description}</p>{i.observations && <p className="mt-2 max-w-3xl text-sm text-ink-2">Observations: {i.observations}</p>}
        <div className="my-7"><ServicePath stops={pathFor(open ? undefined : top?.component, i.affected_service)} /></div>
        <div className="mt-auto"><CaseProgress status={i.status} /></div>
      </div>
      <dl className="grid grid-cols-2 content-start gap-6 bg-white/55 p-6 md:p-8 lg:grid-cols-1">
        <Fact label={open ? "Leading possibility" : "Suspected origin"} note={top && words(top.category)}>{top ? <span className={open ? "text-review" : "text-bad"}>{serviceName(top.component)}</span> : open ? "None named" : "Not known yet"}</Fact>
        <Fact label="Confidence" note={top ? "Gemini's own rating" : undefined}>{top ? <Confidence level={top.model_confidence} /> : open ? "Not rated" : "No rating yet"}</Fact>
        <Fact label="Evidence verified">{top ? `${cites.valid} of ${cites.total} citations` : open ? "None cited" : "None yet"}</Fact>
        <Fact label={i.resolved_at ? "Resolved after" : "Elapsed"}>{duration((end - Date.parse(i.created_at)) / 1000)}</Fact>
      </dl>
    </section>);
}

function Progress({ run, onCancel, onRetry, busy }: { run: Run; onCancel?: () => void; onRetry?: () => void; busy: boolean }) {
  const reached = new Map(run.stage_log.map((s) => [s.stage, s]));
  const running = ["queued", "running"].includes(run.status);
  return (
    <Card className="h-fit"><CardHeader title="Investigation progress" subtitle={`run v${run.version} · ${run.status}`} />
      <CardBody>
        <ol className="text-sm">{STAGES.map((s, i) => {
          const e = reached.get(s);
          const current = running && run.stage === s;
          const skipped = !e && !running;
          const next = i < STAGES.length - 1;
          return (
            <li key={s} className={cn("relative flex gap-3", next && "pb-3.5")}>
              {next && <span className={cn("absolute left-[8px] top-3 h-full w-[3px]", e && !current ? "bg-brand" : "bg-border")} aria-hidden />}
              <span className={cn("relative z-10 mt-px flex h-[19px] w-[19px] shrink-0 items-center justify-center rounded-full border-[3px]", current ? "animate-pulse border-primary bg-lavender" : e ? "border-brand bg-brand text-white" : "border-border bg-surface")} aria-hidden>{e && !current && <Check className="h-2.5 w-2.5" strokeWidth={5} />}</span>
              <div className={cn("min-w-0 font-semibold", current && "font-extrabold", !e && "font-medium text-muted")}>{LABEL[s]}{skipped && <span className="text-xs"> (not run)</span>}
                {e?.detail && <div className="break-words text-xs font-medium text-muted">{e.detail}</div>}
                {e && <div className="font-mono text-[11px] font-normal text-muted">{new Date(e.at).toLocaleTimeString()}</div>}</div>
            </li>);
        })}</ol>
        {run.error && <div className={cn("mt-4 rounded-md p-3 text-[13px]", run.status === "inconclusive" ? "bg-review-soft" : "bg-warn-soft")}>
          <div className="mb-1 flex items-center gap-1.5 font-bold">{run.status === "inconclusive" ? <CircleHelp className="h-3.5 w-3.5 text-review" aria-hidden /> : <TriangleAlert className="h-3.5 w-3.5 text-warn" aria-hidden />}{titleCase(run.status)}</div>{run.error}</div>}
        <div className="mt-4 flex gap-2 empty:hidden">
          {onCancel && <Button size="sm" variant="danger" onClick={onCancel} loading={busy}><Square className="h-3.5 w-3.5" />Cancel</Button>}
          {onRetry && <Button size="sm" variant="secondary" onClick={onRetry} loading={busy}><RotateCcw className="h-3.5 w-3.5" />Retry</Button>}
        </div>
        <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 border-t border-border pt-4 text-xs [&>dd]:break-words [&>dd]:text-right [&>dd]:font-mono [&>dt]:text-muted">
          <dt>Duration</dt><dd>{run.duration_seconds != null ? `${run.duration_seconds}s` : "—"}</dd>
          <dt>Model</dt><dd>{run.model ?? "—"}</dd>
          <dt>Gemini calls</dt><dd>{run.api_calls}</dd>
          <dt>Tokens in / out</dt><dd>{run.input_tokens} / {run.output_tokens}</dd>
          <dt>Est. cost</dt><dd>{run.estimated_cost_usd != null ? `$${run.estimated_cost_usd.toFixed(5)}` : "unavailable (no price known for this model)"}</dd>
          <dt>Rounds</dt><dd>{run.rounds}</dd>
        </dl>
        <div className="mt-4 border-t border-border pt-3"><div className="mb-1.5 text-xs text-muted">Telemetry sources</div>
          {Object.entries(run.source_status ?? {}).map(([k, v]) => <div key={k} className="flex items-center justify-between py-1 text-[13px]"><span className="capitalize">{k}</span><StatusBadge s={v.status} /></div>)}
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
  const ranked = useMemo(() => rankEvidence(data.evidence, data.hypotheses), [data.evidence, data.hypotheses]);
  const [top, ...others] = data.hypotheses;
  const { run } = data;
  return (
    <div className="grid gap-5">
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "hyp", label: `Hypotheses (${data.hypotheses.length})` }, { id: "evidence", label: `Evidence (${data.evidence.length})` },
        { id: "diag", label: `Diagnostic checks (${data.diagnostics.length})` }, { id: "graph", label: "Dependency graph" }]} />
      {tab === "hyp" && <>
        {top ? <TopHypothesis h={top} onCode={openCode} inconclusive={run.status === "inconclusive"} />
          : <Card><Empty title="No hypotheses">{run.error ?? "The investigation did not produce hypotheses."}</Empty></Card>}
        {run.summary && <div className="grid gap-5 md:grid-cols-2">
          <section className="rounded-xl bg-sage p-5"><h3 className="flex items-center gap-2 font-extrabold tracking-tight"><CheckCircle2 className="h-[18px] w-[18px] text-ok" aria-hidden />What TraceIQ found</h3>
            <p className="mt-2 text-sm leading-relaxed">{run.summary}</p><p className="mt-3 text-xs text-ink-2">Written by Gemini. Probable until a person confirms it.</p></section>
          <section className="rounded-xl bg-review-soft p-5"><h3 className="flex items-center gap-2 font-extrabold tracking-tight"><Eye className="h-[18px] w-[18px] text-review" aria-hidden />What still needs review</h3>
            <p className="mt-2 text-sm leading-relaxed">{run.overall_uncertainty || "Gemini did not report any remaining uncertainty. A person should still check the evidence."}</p>
            {!!run.missing_information.length && <><p className="mt-3 text-[13px] font-bold">Missing information</p><ul className="mt-1 list-disc space-y-1 pl-5 text-sm">{run.missing_information.map((m) => <li key={m}>{m}</li>)}</ul></>}</section>
        </div>}
        {!!data.evidence.length && <Card><CardHeader title="Key evidence" subtitle={top ? "What the top explanation rests on, most relevant first" : "Most relevant to the service map first"} action={<button className="cursor-pointer whitespace-nowrap text-[13px] font-bold text-accent" onClick={() => setTab("evidence")}>See all {data.evidence.length}</button>} />
          <EvidenceList items={ranked.slice(0, 5)} hypotheses={data.hypotheses} onOpen={setEv} /></Card>}
        {!!others.length && <Card><CardHeader title="Other explanations considered" subtitle="Ranked lower. Kept here so a reviewer can disagree." /><div className="divide-y divide-border/70">{others.map((h) => <OtherHypothesis key={h.id} h={h} onCode={openCode} />)}</div></Card>}
      </>}
      {tab === "evidence" && <Card><EvidenceList items={ranked} hypotheses={data.hypotheses} onOpen={setEv} scroll /></Card>}
      {tab === "diag" && <Card>{data.diagnostics.length ? <ul className="divide-y divide-border/70">{data.diagnostics.map((d) => (
        <li key={d.id} className="grid gap-2 px-5 py-4 text-sm"><div className="flex flex-wrap items-center gap-2.5"><Cpu className="h-4 w-4 text-info" aria-hidden /><span className="font-bold">{d.tool}</span><span className="text-muted">on {d.target}</span>
          <StatusBadge s={d.status} /><span className="text-xs text-muted">requested by {d.requested_by}, <span className="font-mono">{d.duration_ms} ms</span></span>
          {d.evidence_code && <button className="cursor-pointer font-mono text-xs text-accent" onClick={() => openCode(d.evidence_code!)}>{d.evidence_code}</button>}</div>
          <pre className="max-h-40 overflow-auto rounded-md bg-surface-2 p-3 font-mono text-xs text-ink-2">{JSON.stringify(d.result, null, 1)}</pre></li>))}</ul> : <Empty title="No diagnostic checks were run" />}</Card>}
      {tab === "graph" && <GraphForRun suspect={top?.component} />}
      {incident.runs[0]?.id === run.id && <ReviewPanel data={data} incident={incident} />}
      <RecoveryPanel incident={incident} />
      <EvidenceSheet id={ev} onClose={() => setEv(null)} />
    </div>);
}

function Citations({ h, relation, onCode, none }: { h: Hypothesis; relation: "supporting" | "contradicting"; onCode: (c: string) => void; none: string }) {
  const links = h.links.filter((l) => l.relation === relation);
  if (!links.length) return <span className="text-[13px] text-muted">{none}</span>;
  return <span className="flex flex-wrap gap-1.5">{links.map((l) => (
    <button key={l.cited_code} onClick={() => onCode(l.cited_code)} disabled={!l.evidence_id} title={l.check_notes}
      className={cn("cursor-pointer rounded-sm border px-2 py-1 font-mono text-[13px] font-semibold leading-none disabled:cursor-not-allowed", l.valid ? "border-ok-fill bg-ok-soft text-ok hover:border-ok" : "border-border bg-surface-2 text-muted line-through")}>{l.cited_code}</button>))}</span>;
}

/** Problems TraceIQ's own checks found in what the model cited. */
const CheckNotes = ({ h, onCode }: { h: Hypothesis; onCode: (c: string) => void }) => <>
  {!!h.validation_details.invalid_references?.length && <p className="text-[13px] text-warn">Invalid references: <span className="font-mono">{h.validation_details.invalid_references.join(", ")}</span></p>}
  {!!h.validation_details.ignored_contradictions?.length && <p className="text-[13px] text-warn">Contradicting evidence not acknowledged by the model:{h.validation_details.ignored_contradictions.map((c) => <button key={c} className="ml-1.5 cursor-pointer font-mono text-accent" onClick={() => onCode(c)}>{c}</button>)}</p>}</>;

function TopHypothesis({ h, onCode, inconclusive }: { h: Hypothesis; onCode: (c: string) => void; inconclusive: boolean }) {
  const cites = citationCount(h);
  return (
    <Card id="diagnosis" className={cn("border-2", inconclusive ? "border-review-fill" : "border-brand")}>
      <div className="grid gap-6 p-6 md:grid-cols-[minmax(0,1fr)_230px] md:p-7">
        <div>
          <p className={cn("text-sm font-bold", inconclusive ? "text-review" : "text-bad")}>{inconclusive ? "Leading possibility, not a conclusion" : "Likely root cause"}</p>
          <h2 className="mt-1 text-[30px] font-extrabold leading-[1.08] tracking-[-0.035em] md:text-[36px]">{serviceName(h.component)}</h2>
          <p className="text-lg font-bold text-ink-2 first-letter:uppercase">{words(h.category)}</p>
          <p className="mt-4 text-[17px] font-bold leading-snug">{h.description}</p><p className="mt-2 text-sm leading-relaxed text-ink-2">{h.reasoning}</p>
        </div>
        <dl className="grid content-start gap-5 rounded-lg bg-[#f7f5fb] p-5 text-sm">
          <div><dt className="text-[13px] text-muted">TraceIQ's check</dt><dd className="mt-1.5" title={VALIDATION_HELP[h.validation_status]}><StatusBadge s={h.validation_status} /></dd><dd className="mt-1.5 text-xs leading-snug text-muted">{VALIDATION_HELP[h.validation_status]}</dd></div>
          <div><dt className="text-[13px] text-muted">Citations verified</dt><dd className="text-[22px] font-extrabold tabular-nums leading-tight">{cites.valid} <span className="text-base font-semibold text-muted">of {cites.total}</span></dd></div>
          {h.model_confidence && <div><dt className="text-[13px] text-muted">Model confidence</dt><dd className="text-[19px] font-extrabold"><Confidence level={h.model_confidence} /></dd><dd className="text-xs text-muted">Self-rated and uncalibrated</dd></div>}
        </dl>
      </div>
      <div className="grid gap-3 border-t border-border/70 px-6 py-5 md:px-7">
        <div className="grid gap-1.5 sm:grid-cols-[150px_1fr] sm:items-center"><span className="text-[13px] font-bold">Supporting evidence</span><Citations h={h} relation="supporting" onCode={onCode} none="none" /></div>
        <div className="grid gap-1.5 sm:grid-cols-[150px_1fr] sm:items-center"><span className="text-[13px] font-bold">Contradicting</span><Citations h={h} relation="contradicting" onCode={onCode} none="none cited" /></div>
        <CheckNotes h={h} onCode={onCode} />
      </div>
      <div className="flex gap-3 bg-review-soft px-6 py-4 text-sm md:px-7"><Eye className="mt-0.5 h-[18px] w-[18px] shrink-0 text-review" aria-hidden /><div className="grid gap-1 leading-relaxed">
        <p><b className="text-review">Uncertainty: </b>{h.uncertainty}</p>
        {!!h.missing_information.length && <p className="text-ink-2">Missing: {h.missing_information.join("; ")}</p>}
        {h.suggested_check && <p className="text-ink-2">Suggested read-only check: <span className="font-mono text-[13px]">{h.suggested_check}</span></p>}</div></div>
    </Card>);
}

function OtherHypothesis({ h, onCode }: { h: Hypothesis; onCode: (c: string) => void }) {
  return (
    <article className="grid grid-cols-[32px_minmax(0,1fr)] gap-x-4 px-5 py-5 text-sm">
      <span className="flex h-8 w-8 items-center justify-center rounded-md bg-surface-2 font-extrabold text-ink-2">{h.rank}</span>
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5"><h3 className="text-base font-extrabold tracking-tight">{serviceName(h.component)}<span className="font-semibold text-muted">, {words(h.category)}</span></h3>
          <span title={VALIDATION_HELP[h.validation_status]}><StatusBadge s={h.validation_status} /></span>{h.model_confidence && <span className="text-xs text-muted">model self-rated: {h.model_confidence}</span>}</div>
        <p className="font-semibold">{h.description}</p><p className="leading-relaxed text-ink-2">{h.reasoning}</p>
        <div className="flex flex-wrap items-center gap-2"><span className="text-[13px] text-muted">Supporting</span><Citations h={h} relation="supporting" onCode={onCode} none="none" /></div>
        <div className="flex flex-wrap items-center gap-2"><span className="text-[13px] text-muted">Contradicting</span><Citations h={h} relation="contradicting" onCode={onCode} none="none cited" /></div>
        <CheckNotes h={h} onCode={onCode} />
        <p className="text-[13px] text-ink-2"><b className="text-review">Uncertainty: </b>{h.uncertainty}</p>
        {!!h.missing_information.length && <p className="text-[13px] text-muted">Missing: {h.missing_information.join("; ")}</p>}
        {h.suggested_check && <p className="text-[13px] text-muted">Suggested read-only check: <span className="font-mono">{h.suggested_check}</span></p>}
      </div>
    </article>);
}

function GraphForRun({ suspect }: { suspect?: string }) {
  const s = useQuery({ queryKey: ["svc-health"], queryFn: () => api<{ services: ServiceStatus[] }>("/api/services/health") });
  const deps = useQuery({ queryKey: ["deps"], queryFn: () => api<{ configured: { source: string; target: string }[]; observed: { source: string; target: string; calls: number }[] }>("/api/dependencies") });
  if (!s.data || !deps.data) return <Spinner />;
  const affected = ["api-gateway", "order-service", "payment-service"].filter((x) => x !== suspect);
  return <Card><CardHeader title="Dependency graph (current state)" subtitle="The top hypothesis is marked as the likely origin. Services that call it may be affected." />
    <CardBody><DependencyGraph services={s.data.services} edges={deps.data.configured} observed={deps.data.observed} suspect={suspect} affected={affected} height={360} /></CardBody></Card>;
}

const DECISION: Record<string, [string, "ok" | "review" | "muted"]> = { confirm: ["Diagnosis confirmed", "ok"], correct: ["Diagnosis corrected", "review"], reject: ["Diagnosis rejected", "muted"], stop: ["Investigation stopped", "muted"] };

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
    <Card className={cn(reviewable && "border-2 border-review-fill")}><CardHeader title={reviewable ? "Needs human review" : "Engineer review"} subtitle="Confirm, correct or reject the diagnosis. Recovery approval is a separate later step." />
      <CardBody className="grid gap-4 text-sm">
        {incident.reviews.length > 0 && <ul className="grid gap-2">{incident.reviews.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-[#f7f5fb] px-4 py-3"><Badge t={DECISION[r.decision]?.[1] ?? "muted"}>{DECISION[r.decision]?.[0] ?? r.decision}</Badge>
            {r.corrected_component && <b>{serviceName(r.corrected_component)}, {words(r.corrected_category ?? "")}</b>}<span className="text-[13px] text-muted">by {r.user_email}, {fmtTime(r.created_at)}</span>{r.comment && <span className="basis-full text-ink-2">“{r.comment}”</span>}</li>))}</ul>}
        {!can("review") && <p className="text-muted">Your role can view but not review diagnoses.</p>}
        {can("review") && !reviewable && <p className="text-muted">No review pending (incident is {st.replace(/_/g, " ")}).</p>}
        {can("review") && reviewable && <>
          <div className="flex flex-wrap gap-2">{[["confirm", "Confirm", CheckCircle2], ["correct", "Correct", CircleDot], ["reject", "Reject", XCircle], ["stop", "Stop investigation", Square]].map(([v, l, I]) => {
            const Icon = I as typeof CheckCircle2;
            const disabled = v === "confirm" && (st !== "awaiting_review" || !data.hypotheses.length);
            return <Button key={v as string} variant={f.decision === v ? "default" : "secondary"} aria-pressed={f.decision === v} disabled={disabled} onClick={() => setF({ ...f, decision: v as string })}><Icon className="h-4 w-4" />{l as string}</Button>; })}</div>
          {f.decision === "confirm" && !!data.hypotheses.length && <Field label="Hypothesis being confirmed"><Select value={f.hypothesis_id} onChange={(e) => setF({ ...f, hypothesis_id: e.target.value })}>
            {data.hypotheses.map((h) => <option key={h.id} value={h.id}>#{h.rank} {h.component} — {h.category}</option>)}</Select></Field>}
          {f.decision === "correct" && <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Actual component"><Select value={f.corrected_component} onChange={(e) => setF({ ...f, corrected_component: e.target.value })}>{COMPONENTS.map((c) => <option key={c}>{c}</option>)}</Select></Field>
            <Field label="Actual cause category"><Select value={f.corrected_category} onChange={(e) => setF({ ...f, corrected_category: e.target.value })}>{CATEGORIES.map((c) => <option key={c} value={c}>{c.replace(/_/g, " ")}</option>)}</Select></Field></div>}
          {["correct", "reject"].includes(f.decision) && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={f.reinvestigate} onChange={(e) => setF({ ...f, reinvestigate: e.target.checked })} />Start a bounded re-investigation with my feedback</label>}
          <Field label="Comment"><Textarea value={f.comment} onChange={(e) => setF({ ...f, comment: e.target.value })} maxLength={2000} /></Field>
          {m.isError && <ErrorState error={m.error} />}
          <div><Button onClick={() => m.mutate()} loading={m.isPending}>Submit decision</Button></div></>}
      </CardBody></Card>);
}

// Panel heading per recovery state: [heading, tint, icon, icon colour]
const RECOVERY: Record<string, [string, string, LucideIcon, string]> = {
  pending: ["Recovery approval required", "bg-warn-soft", UserCheck, "text-warn"], approved: ["Approved. Waiting for the fix to be applied", "bg-powder", ShieldCheck, "text-info"],
  verification_pending: ["Checking the recovery", "bg-powder", Clock, "text-info"], verified: ["The fix worked", "bg-sage", CheckCircle2, "text-ok"],
  verification_failed: ["The fix did not pass the checks", "bg-warn-soft", TriangleAlert, "text-warn"], blocked: ["Recovery blocked by a person", "bg-surface-2", XCircle, "text-ink-2"] };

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
  const [heading, tint, Icon, ink] = RECOVERY[ra.status] ?? [`Recovery ${words(ra.status)}`, "bg-surface-2", UserCheck, "text-ink-2"];
  return (
    <section className="mt-4 overflow-hidden rounded-2xl border-2 border-border bg-surface" aria-label="Recovery">
      <div className={cn("flex flex-wrap items-center gap-4 px-6 py-5", tint)}><span className={cn("flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-white/80", ink)}><Icon className="h-6 w-6" aria-hidden /></span>
        <div className="min-w-0 flex-1"><h2 className="text-[22px] font-extrabold leading-tight tracking-[-0.025em]">{heading}</h2><p className="text-sm text-ink-2">Human approval required. Approving never runs anything: a person applies the fix, then TraceIQ checks it.</p></div><StatusBadge s={ra.status} /></div>
      <div className="grid gap-5 p-6 text-sm">
        <div><p className="text-[13px] text-muted">Recommended action (v{ra.version}) for {serviceName(ra.component)}, {words(ra.category)}</p><p className="mt-1 text-lg font-extrabold leading-snug tracking-tight">{ra.action}</p></div>
        <div className="grid gap-x-8 gap-y-4 md:grid-cols-3">
          <div><h3 className="text-[13px] font-bold">Reason</h3><p className="mt-1 leading-relaxed text-ink-2">{ra.reason}</p></div>
          <div><h3 className="text-[13px] font-bold">Expected outcome</h3><p className="mt-1 leading-relaxed text-ink-2">{ra.expected_outcome}</p></div>
          <div><h3 className="flex items-center gap-1.5 text-[13px] font-bold text-warn"><TriangleAlert className="h-3.5 w-3.5" aria-hidden />Potential risks</h3><p className="mt-1 leading-relaxed text-ink-2">{ra.risks}</p></div></div>
        <dl className="grid gap-x-6 gap-y-2 border-t border-border/70 pt-4 sm:grid-cols-[170px_1fr] [&>dt]:text-muted">
          <dt>Supporting evidence</dt><dd className="font-mono text-[13px]">{ra.supporting_evidence.join(", ") || "—"}</dd>
          <dt>Operator instructions</dt><dd className="w-fit rounded-sm bg-surface-2 px-2 py-1 font-mono text-[13px]">{ra.operator_instructions}</dd>
          {ra.decided_at && <><dt>Human decision</dt><dd>{fmtTime(ra.decided_at)}{ra.decision_comment && `, “${ra.decision_comment}”`}</dd></>}
        </dl>
        {ra.status === "pending" && can("recovery.decide") && <div className="grid gap-4 rounded-lg bg-[#f7f5fb] p-5">
          <Field label="Decision comment"><Textarea value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
          {decide.isError && <ErrorState error={decide.error} />}
          <div className="flex flex-wrap gap-2"><Button onClick={() => decide.mutate(true)} loading={decide.isPending}>Approve recovery</Button>
            <Button variant="danger" onClick={() => decide.mutate(false)} loading={decide.isPending}>Block recovery</Button></div></div>}
        {ra.status === "pending" && !can("recovery.decide") && <p className="text-muted">Your role can view this recommendation but not decide on it.</p>}
        {["approved", "verification_failed"].includes(ra.status) && can("recovery.decide") && <div className="grid gap-4 rounded-lg bg-[#f7f5fb] p-5">
          <ol className="grid list-decimal gap-1 pl-5"><li>An authorized operator performs the approved action{ra.lab_operation ? " (button below)" : ` on the host: ${ra.operator_instructions}`}.</li><li>Verify with fresh telemetry and test checkouts.</li></ol>
          {perform.data && <p className={cn("font-bold", perform.data.success ? "text-ok" : "text-bad")}>Operation {perform.data.operation}: {perform.data.success ? "applied" : "failed"}</p>}
          {(perform.isError || verify.isError) && <ErrorState error={perform.error ?? verify.error} />}
          <div className="flex flex-wrap gap-2">{ra.lab_operation && <Button variant={perform.data?.success ? "secondary" : "default"} onClick={() => perform.mutate()} loading={perform.isPending}>Perform approved recovery</Button>}
            <Button variant={ra.lab_operation && !perform.data?.success ? "secondary" : "default"} onClick={() => verify.mutate()} loading={verify.isPending}><Clock className="h-4 w-4" />Verify recovery now</Button></div></div>}
        {v && <div className={cn("rounded-lg p-5", v.passed ? "bg-sage" : "bg-warn-soft")}>
          <p className="font-extrabold">{v.passed ? "Recovery verified" : "Verification failed"}<span className="font-medium text-ink-2">, {fmtTime(v.finished_at)}</span></p>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">{Object.entries(v.checks).map(([k, ok]) => <li key={k} className="flex items-center gap-2 first-letter:uppercase">{ok ? <CheckCircle2 className="h-4 w-4 shrink-0 text-ok" aria-label="passed" /> : <XCircle className="h-4 w-4 shrink-0 text-bad" aria-label="failed" />}{words(k)}</li>)}</ul>
          <p className="mt-3 text-ink-2">Test checkouts: {v.test_traffic.succeeded}/{v.test_traffic.requested} succeeded</p></div>}
      </div></section>);
}
