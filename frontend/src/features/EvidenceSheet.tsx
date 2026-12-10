import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "@/services/api";
import { Badge, ErrorState, Sheet, Spinner, StatusBadge } from "@/components/ui";
import type { Evidence } from "@/types";
import { fmtTime } from "@/lib/utils";

interface Detail { evidence: Evidence; associations: { hypothesis_id: string; rank: number; component: string; category: string; relation: string; valid: boolean; check_notes: string }[] }

export function EvidenceSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ["evidence", id], queryFn: () => api<Detail>(`/api/evidence/${id}`), enabled: !!id });
  const e = q.data?.evidence;
  return (
    <Sheet open={!!id} onClose={onClose} title={e ? `Evidence ${e.code}` : "Evidence"} wide>
      {q.isLoading && <Spinner />}{q.isError && <ErrorState error={q.error} />}
      {e && <div className="grid gap-5 text-sm">
        <dl className="grid grid-cols-[140px_1fr] gap-x-4 gap-y-2">
          <dt className="text-muted">Evidence ID</dt><dd className="font-mono">{e.code}</dd>
          <dt className="text-muted">Type / source</dt><dd><Badge t="info">{e.type}</Badge> <span className="text-muted">via {e.source}</span></dd>
          <dt className="text-muted">Service</dt><dd>{e.service ?? "—"}</dd>
          <dt className="text-muted">Timestamp</dt><dd>{fmtTime(e.timestamp)}</dd>
          <dt className="text-muted">Trace ID</dt><dd className="font-mono text-xs break-all">{e.trace_id ? <Link className="text-accent" to={`/app/telemetry?tab=traces&trace=${e.trace_id}`}>{e.trace_id}</Link> : "—"}</dd>
          <dt className="text-muted">Request ID</dt><dd className="font-mono text-xs break-all">{e.request_id ?? "—"}</dd>
          <dt className="text-muted">Collected in round</dt><dd>{e.round}</dd>
          <dt className="text-muted">Snapshot hash</dt><dd className="font-mono text-[10px] text-muted break-all">{e.sha256}</dd>
        </dl>
        <div><h4 className="mb-1 text-xs font-medium text-muted">Summary</h4><p>{e.summary}</p></div>
        <div><h4 className="mb-1 text-xs font-medium text-muted">Why it was selected (DER score {e.der_score.toFixed(3)})</h4>
          <div className="flex flex-wrap gap-1.5">{Object.entries(e.der_factors).map(([k, v]) => <Badge key={k} t="muted">{k}: {String(v)}</Badge>)}</div></div>
        <div><h4 className="mb-1 text-xs font-medium text-muted">Associated hypotheses</h4>
          {q.data!.associations.length ? <ul className="grid gap-1.5">{q.data!.associations.map((a) => (
            <li key={a.hypothesis_id + a.relation} className="flex flex-wrap items-center gap-2"><Badge t="primary">#{a.rank} {a.component} · {a.category.replace(/_/g, " ")}</Badge>
              <Badge t={a.relation === "supporting" ? "ok" : "bad"}>{a.relation}</Badge><StatusBadge s={a.valid ? "ok" : "failed"} /><span className="text-xs text-muted">{a.check_notes}</span></li>))}</ul>
            : <p className="text-muted">Not cited by any hypothesis.</p>}</div>
        <div><h4 className="mb-1 text-xs font-medium text-muted">Collected evidence (sensitive values redacted)</h4>
          <pre className="max-h-96 overflow-auto rounded-md border border-border bg-bg p-3 text-xs">{JSON.stringify(e.content, null, 2)}</pre></div>
      </div>}
    </Sheet>);
}
