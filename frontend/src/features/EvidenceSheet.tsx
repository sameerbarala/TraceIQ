import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "@/services/api";
import { Check, Eye } from "lucide-react";
import { Badge, ErrorState, Sheet, Spinner } from "@/components/ui";
import { serviceName, words } from "@/features/CaseParts";
import type { Evidence } from "@/types";
import { fmtTime } from "@/lib/utils";

interface Detail { evidence: Evidence; associations: { hypothesis_id: string; rank: number; component: string; category: string; relation: string; valid: boolean; check_notes: string }[] }

export function EvidenceSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ["evidence", id], queryFn: () => api<Detail>(`/api/evidence/${id}`), enabled: !!id });
  const e = q.data?.evidence;
  return (
    <Sheet open={!!id} onClose={onClose} title={e ? `Evidence ${e.code}` : "Evidence"} wide>
      {q.isLoading && <Spinner />}{q.isError && <ErrorState error={q.error} />}
      {e && <div className="grid gap-6 text-sm">
        <p className="rounded-lg bg-powder p-5 text-[17px] font-bold leading-snug">{e.summary}</p>
        <dl className="grid grid-cols-[140px_1fr] gap-x-4 gap-y-2">
          <dt className="text-muted">Evidence ID</dt><dd className="font-mono">{e.code}</dd>
          <dt className="text-muted">Type / source</dt><dd><Badge t="info">{e.type}</Badge> <span className="text-muted">via {e.source}</span></dd>
          <dt className="text-muted">Service</dt><dd>{e.service ? serviceName(e.service) : "—"}</dd>
          <dt className="text-muted">Timestamp</dt><dd className="font-mono text-[13px]">{fmtTime(e.timestamp)}</dd>
          <dt className="text-muted">Trace ID</dt><dd className="font-mono text-xs break-all">{e.trace_id ? <Link className="text-accent" to={`/app/telemetry?tab=traces&trace=${e.trace_id}`}>{e.trace_id}</Link> : "—"}</dd>
          <dt className="text-muted">Request ID</dt><dd className="font-mono text-xs break-all">{e.request_id ?? "—"}</dd>
          <dt className="text-muted">Collected in round</dt><dd>{e.round}</dd>
          <dt className="text-muted">Snapshot hash</dt><dd className="font-mono text-[11px] text-muted break-all">{e.sha256}</dd>
        </dl>
        <div><h4 className="mb-2 text-sm font-extrabold">Why it was selected (DER score <span className="font-mono">{e.der_score.toFixed(3)}</span>)</h4>
          <div className="flex flex-wrap gap-1.5">{Object.entries(e.der_factors).map(([k, v]) => <Badge key={k} t="muted" className="font-mono font-medium">{words(k)}: {String(v)}</Badge>)}</div></div>
        <div><h4 className="mb-2 text-sm font-extrabold">Associated hypotheses</h4>
          {q.data!.associations.length ? <ul className="grid gap-1.5">{q.data!.associations.map((a) => (
            <li key={a.hypothesis_id + a.relation} className="rounded-md border border-border/80 px-4 py-3"><div className="flex flex-wrap items-center gap-x-3 gap-y-1"><b>#{a.rank} {serviceName(a.component)}, {words(a.category)}</b><span className="text-muted">{a.relation}</span>
              {a.valid ? <Badge t="ok"><Check className="h-3 w-3" strokeWidth={3} aria-hidden />Verified</Badge> : <Badge t="review"><Eye className="h-3 w-3" aria-hidden />Needs review</Badge>}</div>{a.check_notes && a.check_notes !== "ok" && <p className="mt-1 text-[13px] text-muted">{a.check_notes}</p>}</li>))}</ul>
            : <p className="text-muted">Not cited by any hypothesis.</p>}</div>
        <div><h4 className="mb-2 text-sm font-extrabold">Collected evidence (sensitive values redacted)</h4>
          <pre className="max-h-96 overflow-auto rounded-md bg-surface-2 p-4 font-mono text-xs leading-relaxed">{JSON.stringify(e.content, null, 2)}</pre></div>
      </div>}
    </Sheet>);
}
