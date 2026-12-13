// Building blocks shared by the dashboard and the incident page: the service path, confidence, case progress and evidence rows.
import { ChartLine, Check, CircleDashed, Crosshair, Eye, FileText, HeartPulse, Stethoscope, TriangleAlert, Waypoints, type LucideIcon } from "lucide-react";
import { Badge, Empty } from "@/components/ui";
import type { Evidence, Hypothesis } from "@/types";
import { cn } from "@/lib/utils";

export const SERVICE_NAME: Record<string, string> = { "api-gateway": "API Gateway", "order-service": "Order Service", "payment-service": "Payment Service", postgresql: "PostgreSQL" };
export const serviceName = (id: string) => SERVICE_NAME[id] ?? (id === "unknown" ? "Not identified" : id);
export const words = (s: string) => s.replace(/_/g, " ");
export const duration = (seconds: number) => {
  const m = Math.floor(seconds / 60);
  return seconds < 60 ? `${Math.max(0, Math.round(seconds))} s` : m < 60 ? `${m} min ${Math.round(seconds % 60)} s` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`;
};

const ORDER = ["api-gateway", "order-service", "payment-service", "postgresql"];
export type StopState = "origin" | "alarm" | "affected" | "ok" | "down" | "failing" | "unknown";
/** The stops between the alarm and the suspected origin. ShopIQ's calls run in ORDER, so every earlier stop depends on the origin. */
export const pathFor = (origin: string | undefined, alarm: string): Record<string, StopState> => {
  const at = ORDER.indexOf(origin ?? "");
  return Object.fromEntries(ORDER.map((id, i) => [id, i === at ? "origin" : id === alarm ? "alarm" : at < 0 ? "unknown" : i < at ? "affected" : "ok"]));
};
const STOP: Record<StopState, [string, string, string, LucideIcon]> = {
  origin: ["Likely origin", "bg-bad-soft border-bad-fill text-bad", "text-bad", Crosshair], alarm: ["Alarm seen here", "bg-warn-soft border-warn-fill text-warn", "text-warn", TriangleAlert],
  affected: ["Depends on the origin", "bg-warn-soft border-warn-fill text-warn", "text-warn", TriangleAlert],
  down: ["Unavailable", "bg-bad-soft border-bad-fill text-bad", "text-bad", TriangleAlert], failing: ["Errors", "bg-bad-soft border-bad-fill text-bad", "text-bad", TriangleAlert], ok: ["Not suspected", "bg-ok-soft border-ok-fill text-ok", "text-ok", Check], unknown: ["No finding", "bg-surface border-border text-muted", "text-muted", CircleDashed] };

/** The route a checkout takes, with the point where it broke. */
export function ServicePath({ stops, labels }: { stops: Record<string, StopState>; labels?: Partial<Record<StopState, string>> }) {
  return (
    <ol className="grid gap-4 sm:grid-cols-4 sm:gap-0" aria-label="Service path">{ORDER.map((id, i) => {
      const s = stops[id] ?? "unknown";
      const [label, ring, text, Icon] = STOP[s];
      const next = stops[ORDER[i + 1]];
      const hot = s !== "ok" && s !== "unknown" && (next === "origin" || next === "affected" || next === "alarm" || next === "down" || next === "failing");
      return (
        <li key={id} className="relative flex items-center gap-3 sm:block">
          {i < 3 && <span className={cn("absolute left-[21px] top-11 h-4 w-1 sm:left-11 sm:right-0 sm:top-[20px] sm:h-1 sm:w-auto", hot ? "bg-brand" : "bg-border")} aria-hidden />}
          <span className={cn("relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-[3px]", ring)}><Icon className="h-[18px] w-[18px]" strokeWidth={2.5} aria-hidden /></span>
          <div className="sm:mt-2.5 sm:pr-3"><div className="font-extrabold leading-tight tracking-tight">{serviceName(id)}</div><div className={cn("text-[13px] font-bold", text)}>{labels?.[s] ?? label}</div></div>
        </li>);
    })}</ol>);
}

/** Gemini's own low / medium / high rating. Three steps and no percentage, because the model gives no calibrated number. */
export function Confidence({ level, className }: { level: string | null | undefined; className?: string }) {
  const n = { low: 1, medium: 2, high: 3 }[level ?? ""] ?? 0;
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}><span className="capitalize">{n ? level : "Not rated"}</span>
      <span className="flex items-end gap-1" aria-hidden>{[1, 2, 3].map((i) => <span key={i} className={cn("w-2 rounded-[3px]", i <= n ? "bg-primary" : "bg-border")} style={{ height: 6 + i * 4 }} />)}</span></span>);
}

const STEPS = ["Investigate", "Human review", "Recovery approval", "Verified"];
const STEP_OF: Record<string, number> = { created: 0, queued: 0, investigating: 0, failed: 0, cancelled: 0, awaiting_review: 1, inconclusive: 1, diagnosis_rejected: 1, diagnosis_confirmed: 2, diagnosis_corrected: 2,
  recovery_approval_pending: 2, recovery_blocked: 2, recovery_approved: 3, verification_pending: 3, recovery_unsuccessful: 3, resolved: 4 };
/** Where the case stands, from the incident's own status. */
export function CaseProgress({ status }: { status: string }) {
  const at = STEP_OF[status] ?? 0;
  return (
    <ol className="grid grid-cols-4 gap-2" aria-label="Case progress">{STEPS.map((s, i) => (
      <li key={s} aria-current={i === at ? "step" : undefined}><span className={cn("block h-1.5 rounded-full", i < at ? "bg-primary" : i === at ? "bg-brand/55" : "bg-[#d3cae5]")} aria-hidden />
        <span className={cn("mt-2 flex items-center gap-1.5 text-xs leading-tight sm:text-[13px]", i <= at ? "font-bold text-fg" : "text-ink-2")}>{i < at && <Check className="hidden h-3.5 w-3.5 shrink-0 text-accent sm:block" strokeWidth={3} aria-hidden />}{s}<span className="sr-only">{i < at ? " done" : i === at ? " now" : " not yet"}</span></span></li>))}</ol>);
}

const SOURCE: Record<string, LucideIcon> = { log: FileText, metric: ChartLine, trace: Waypoints, diagnostic: Stethoscope, health: HeartPulse };
/** "Verified" means TraceIQ's own code accepted at least one citation of this item. */
export function evidenceState(e: Evidence, hypotheses: Hypothesis[]): "verified" | "review" | "uncited" {
  const links = hypotheses.flatMap((h) => h.links).filter((l) => l.evidence_id === e.id);
  return links.some((l) => l.valid) ? "verified" : links.length ? "review" : "uncited";
}
export const citationCount = (h: Hypothesis | undefined) => { const l = h?.links.filter((x) => x.relation === "supporting") ?? []; return { valid: l.filter((x) => x.valid).length, total: l.length }; };

const cols = "grid grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-x-3 md:grid-cols-[36px_52px_minmax(0,1fr)_92px_112px]";
export function EvidenceList({ items, hypotheses, onOpen, scroll }: { items: Evidence[]; hypotheses: Hypothesis[]; onOpen: (id: string) => void; scroll?: boolean }) {
  if (!items.length) return <Empty title="No evidence collected">Logs, metrics and traces found for the incident window appear here.</Empty>;
  return (
    <div className={cn(scroll && "table-wrap")}>
      <div className={cn(cols, "sticky top-0 z-[1] hidden border-b border-border bg-surface px-5 py-2.5 text-xs font-bold text-muted md:grid")} aria-hidden><span /><span>ID</span><span>Finding</span><span>Relevance</span><span>State</span></div>
      <ul className="divide-y divide-border/60">{items.map((e) => {
        const Icon = SOURCE[e.type] ?? FileText;
        const st = evidenceState(e, hypotheses);
        return (
          <li key={e.id}><button onClick={() => onOpen(e.id)} className={cn(cols, "w-full cursor-pointer px-5 py-3 text-left text-sm transition-colors hover:bg-[#f8f6fc]")}>
            <span className="flex h-9 w-9 items-center justify-center rounded-md bg-powder text-info" title={e.type}><Icon className="h-[18px] w-[18px]" aria-hidden /><span className="sr-only">{e.type}</span></span>
            <span className="hidden font-mono text-[13px] font-semibold text-accent md:block">{e.code}</span>
            <span className="min-w-0"><span className="block truncate font-semibold">{e.summary}</span>
              <span className="block truncate text-[13px] text-muted"><span className="font-mono md:hidden">{e.code} </span>{e.service ? serviceName(e.service) : "All services"}{e.timestamp && <span className="font-mono text-xs">, {new Date(e.timestamp).toLocaleTimeString([], { hour12: false })}</span>}</span></span>
            <span className="hidden items-center gap-2 md:flex"><span className="h-1.5 w-10 overflow-hidden rounded-full bg-lavender" aria-hidden><span className="block h-full rounded-full bg-brand" style={{ width: `${Math.min(1, Math.max(0, e.der_score)) * 100}%` }} /></span><span className="font-mono text-xs">{e.der_score.toFixed(2)}</span></span>
            <span>{st === "verified" ? <Badge t="ok"><Check className="h-3 w-3" strokeWidth={3} aria-hidden />Verified</Badge> : st === "review" ? <Badge t="review"><Eye className="h-3 w-3" strokeWidth={2.6} aria-hidden />Needs review</Badge> : <span className="px-2 text-xs text-muted">Not cited</span>}</span>
          </button></li>);
      })}</ul>
    </div>);
}

/** Evidence behind the top explanation first, then anything else cited, then by relevance. */
export const rankEvidence = (items: Evidence[], hypotheses: Hypothesis[]) => {
  const key = new Set(hypotheses[0]?.links.filter((l) => l.valid && l.relation === "supporting").map((l) => l.evidence_id));
  const w = { verified: 2, review: 1, uncited: 0 };
  const weight = (e: Evidence) => (key.has(e.id) ? 3 : w[evidenceState(e, hypotheses)]);
  return [...items].sort((a, b) => weight(b) - weight(a) || b.der_score - a.der_score);
};
