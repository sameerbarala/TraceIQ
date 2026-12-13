import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Download, Play } from "lucide-react";
import { api } from "@/services/api";
import { PageHeader } from "@/components/Layout";
import { Badge, Button, Card, CardBody, CardHeader, Empty, ErrorState, Spinner, StatusBadge } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthContext";
import { fmtTime, fmtUsd } from "@/lib/utils";

type Summary = Record<"traceiq" | "baseline", Record<string, number | null>> & { skipped?: string[] };
interface EvalRun { id: string; status: string; model: string; scenario_ids: string[]; order_seed: number; progress: { order?: string[]; done?: string[]; current?: string | null }; summary: Summary; notes: string; error: string | null; created_at: string; finished_at: string | null }
interface ResultRow { scenario_id: string; approach: string; status: string; top1_correct: boolean | null; top3_correct: boolean | null; predicted: { component: string; category: string }[]; duration_seconds: number | null; evidence_refs_total: number; evidence_refs_valid: number; api_calls: number; input_tokens: number; output_tokens: number; error: string | null }

const pct = (v: number | null | undefined) => (v == null ? "n/a" : `${(v * 100).toFixed(0)}%`);
const ROWS: [string, string, (v: number | null | undefined) => string][] = [
  ["top1_accuracy", "Top-1 accuracy", pct], ["top3_accuracy", "Top-3 accuracy", pct], ["mean_duration_s", "Mean investigation time", (v) => (v == null ? "n/a" : `${v.toFixed(1)} s`)],
  ["evidence_reference_validity", "Evidence reference validity", pct], ["evidence_relevance", "Evidence relevance (rubric)", pct],
  ["mean_diagnostic_checks", "Diagnostic checks / run", (v) => (v == null ? "n/a" : v.toFixed(1))], ["total_api_calls", "Gemini API calls", (v) => String(v ?? "n/a")],
  ["total_input_tokens", "Input tokens", (v) => String(v ?? "n/a")], ["total_output_tokens", "Output tokens", (v) => String(v ?? "n/a")],
  ["cost_per_incident", "Estimated cost per incident", (v) => fmtUsd(v)], ["total_estimated_cost_usd", "Total estimated cost", (v) => (v == null ? "unavailable" : `$${v.toFixed(4)}`)], ["inconclusive_rate", "Inconclusive", pct], ["failed_rate", "Failed", pct]];

const metric = (side: Record<string, number | null> | undefined, k: string) =>
  k === "cost_per_incident" ? (side?.total_estimated_cost_usd != null && side.evaluated ? side.total_estimated_cost_usd / side.evaluated : null) : side?.[k];

export function Evaluation() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [sel, setSel] = useState<string | null>(null);
  const list = useQuery({ queryKey: ["evals"], queryFn: () => api<{ runs: EvalRun[]; evaluated: boolean }>("/api/evaluation/results"),
    refetchInterval: (q) => (q.state.data?.runs.some((r) => ["queued", "running"].includes(r.status)) ? 4000 : false) });
  const start = useMutation({ mutationFn: () => api("/api/evaluation/run", { method: "POST", body: {} }), onSuccess: () => qc.invalidateQueries({ queryKey: ["evals"] }) });
  const runs = list.data?.runs ?? [];
  const current = runs.find((r) => r.id === sel) ?? runs.find((r) => r.status === "completed") ?? runs[0];
  const detail = useQuery({ queryKey: ["eval", current?.id, current?.status], queryFn: () => api<{ results: ResultRow[] }>(`/api/evaluation/runs/${current!.id}`), enabled: !!current });
  const s = current?.summary;
  const chart = s?.traceiq?.evaluated ? ([["top1_accuracy", "Right first time"], ["top3_accuracy", "Right in top 3"], ["evidence_reference_validity", "Valid citations"]] as const).map(([k, metric]) => ({ metric, TraceIQ: (s.traceiq[k] ?? 0) * 100, Baseline: (s.baseline?.[k] ?? 0) * 100 })) : [];
  return (
    <>
      <PageHeader title="Evaluation" subtitle="TraceIQ vs a single-prompt Gemini baseline on the same frozen telemetry snapshot, same model, hidden ground truth."
        actions={can("evaluation.run") && <Button onClick={() => start.mutate()} loading={start.isPending}><Play className="h-4 w-4" />Run benchmark</Button>} />
      {start.isError && <div className="mb-4"><ErrorState error={start.error} /></div>}
      {list.isLoading ? <Spinner /> : list.isError ? <ErrorState error={list.error} /> : !runs.length ? (
        <Card><Empty title="Not evaluated">No benchmark has been executed yet, so no accuracy figures are shown. {can("evaluation.run") ? "Run the benchmark (requires a Gemini API key) or use scripts/evaluate.py on the host to include container-stop scenarios." : "An administrator can run it."}</Empty></Card>) : <>
        <div className="mb-4 flex flex-wrap gap-2">{runs.map((r) => <button key={r.id} onClick={() => setSel(r.id)} className={`cursor-pointer rounded-md border px-3 py-1.5 text-[13px] ${r.id === current?.id ? "border-brand bg-lavender font-bold text-[#554b92]" : "border-border text-muted"}`}>{fmtTime(r.created_at)} · {r.status}</button>)}</div>
        {current && <div className="grid gap-5">
          <Card><CardHeader title={`Benchmark ${current.id.slice(0, 8)}`} subtitle={`model ${current.model} · seed ${current.order_seed} · ${current.notes}`} action={<div className="flex items-center gap-2"><StatusBadge s={current.status} />
            <a href={`/api/evaluation/runs/${current.id}/export`}><Button size="sm" variant="secondary"><Download className="h-3.5 w-3.5" />Export</Button></a></div>} />
            <CardBody className="text-sm empty:hidden">{["queued", "running"].includes(current.status) && <p>Progress: {current.progress.done?.length ?? 0}/{current.progress.order?.length ?? current.scenario_ids.length} scenarios {current.progress.current && <>— running <Badge t="info">{current.progress.current}</Badge></>}</p>}
              {current.error && <p className="text-bad">{current.error}</p>}
              {!!s?.skipped?.length && <p className="text-xs text-warn">Skipped (need host-side container stop): {s.skipped.join(", ")}</p>}
              {!s?.traceiq?.evaluated && current.status !== "running" && <p className="text-muted">Not evaluated: no scenario completed in this run.</p>}</CardBody></Card>
          {s?.traceiq?.evaluated ? <div className="grid gap-5 lg:grid-cols-2">
            <Card><CardHeader title="Measured comparison" subtitle={`${s.traceiq.evaluated} scenario runs per approach`} />
              <table className="w-full text-sm"><thead className="text-left text-xs text-muted"><tr><th className="px-5 py-2">Metric</th><th className="px-5 py-2">TraceIQ</th><th className="px-5 py-2">Baseline</th></tr></thead>
                <tbody>{ROWS.map(([k, l, f]) => <tr key={k} className="border-b border-border/50"><td className="px-5 py-2">{l}</td><td className="px-5 py-2 tabular-nums">{f(metric(s.traceiq, k))}</td><td className="px-5 py-2 tabular-nums">{f(metric(s.baseline, k))}</td></tr>)}</tbody></table></Card>
            <Card><CardHeader title="Accuracy and reference validity (%)" /><CardBody><ResponsiveContainer width="100%" height={280}><BarChart data={chart}><CartesianGrid stroke="#ece8f2" vertical={false} />
              <XAxis dataKey="metric" stroke="#716e78" fontSize={12} axisLine={false} tickLine={false} /><YAxis stroke="#716e78" fontSize={12} axisLine={false} tickLine={false} domain={[0, 100]} /><Tooltip cursor={{ fill: "#f7f5fb" }} contentStyle={{ background: "#ffffff", border: "1px solid #d8d1e3", borderRadius: 10, fontSize: 12 }} itemStyle={{ color: "#38363d" }} formatter={(v) => `${Number(v).toFixed(0)}%`} /><Legend itemSorter={null} wrapperStyle={{ fontSize: 12 }} formatter={(v) => <span style={{ color: "#38363d" }}>{v}</span>} />
              <Bar dataKey="TraceIQ" fill="#766ab3" barSize={34} radius={[4, 4, 0, 0]} isAnimationActive={false} /><Bar dataKey="Baseline" fill="#aaa4b8" barSize={34} radius={[4, 4, 0, 0]} isAnimationActive={false} /></BarChart></ResponsiveContainer></CardBody></Card></div> : null}
          <Card><CardHeader title="Per-scenario results" />{detail.isLoading ? <Spinner /> : detail.data?.results.length ? <div className="table-wrap"><table className="w-full text-sm">
            <thead className="text-left text-xs text-muted"><tr>{["Scenario", "Approach", "Status", "Top-1", "Top-3", "Predicted #1", "Valid refs", "Calls", "Tokens", "Time", "Error"].map((h) => <th key={h} className="whitespace-nowrap px-3 py-2 font-bold">{h}</th>)}</tr></thead>
            <tbody>{detail.data.results.map((r, i) => <tr key={i} className="border-b border-border/50"><td className="px-3 py-2">{r.scenario_id}</td><td className="px-3 py-2">{r.approach}</td><td className="px-3 py-2"><StatusBadge s={r.status} /></td>
              <td className="whitespace-nowrap px-3 py-2">{r.top1_correct == null ? "—" : r.top1_correct ? "✓ yes" : "✗ no"}</td><td className="whitespace-nowrap px-3 py-2">{r.top3_correct == null ? "—" : r.top3_correct ? "✓ yes" : "✗ no"}</td>
              <td className="px-3 py-2 text-xs">{r.predicted[0] ? `${r.predicted[0].component} / ${r.predicted[0].category}` : "—"}</td><td className="px-3 py-2">{r.evidence_refs_valid}/{r.evidence_refs_total}</td>
              <td className="px-3 py-2">{r.api_calls}</td><td className="px-3 py-2 text-xs">{r.input_tokens}/{r.output_tokens}</td><td className="px-3 py-2">{r.duration_seconds ?? "—"}s</td><td className="max-w-xs truncate px-3 py-2 text-xs text-muted" title={r.error ?? ""}>{r.error}</td></tr>)}</tbody></table></div> : <Empty title="No per-scenario results yet" />}</Card>
        </div>}</>}
      <Card className="mt-5"><CardHeader title="Methodology and limitations" /><CardBody className="grid gap-2 text-sm text-muted">
        <p>Each scenario: reset lab → healthy warm-up traffic → inject fault → real failing traffic → one telemetry snapshot frozen → TraceIQ and the baseline run on that same snapshot with the same model (order alternates per scenario; scenario order is shuffled with the recorded seed) → scored against ground truth the engine never sees → lab reset.</p>
        <p>Baseline: one prompt with all snapshot evidence in chronological order (max 150 items), no DER ranking, no diagnostics, no extra rounds. TraceIQ additionally performs live read-only checks and may use a second round, so it spends more calls; both costs are reported.</p>
        <p>Costs are estimates from recorded token counts and Google's published paid-tier price. The team runs on the free tier.</p>
        <p>Top-k uses the normalized (component, category) taxonomy; some faults accept two components (documented in evaluation/ground-truth). Evidence relevance uses a deterministic rubric (valid + abnormal + on or adjacent to a ground-truth component). Reference validity does not imply causal correctness. Small sample sizes: treat results as indicative.</p>
      </CardBody></Card>
    </>);
}
