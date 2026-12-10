import { ReactFlow, Background, Controls, MarkerType, type Edge, type Node, Position } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { ServiceStatus } from "@/types";
import { fmtMs, fmtPct } from "@/lib/utils";

const POS: Record<string, { x: number; y: number }> = {
  "api-gateway": { x: 0, y: 80 }, "order-service": { x: 260, y: 80 }, "payment-service": { x: 520, y: 0 }, postgresql: { x: 520, y: 170 } };
const COLOR: Record<string, string> = { healthy: "#22c55e", degraded: "#f59e0b", unavailable: "#ef4444", unknown: "#64748b" };

export function DependencyGraph({ services, edges, observed, suspect, affected, onSelect, height = 300 }: {
  services: ServiceStatus[]; edges: { source: string; target: string; observed_in_traces?: boolean | null }[];
  observed?: { source: string; target: string; calls: number }[]; suspect?: string | null; affected?: string[]; onSelect?: (id: string) => void; height?: number;
}) {
  const nodes: Node[] = services.map((s) => {
    const c = COLOR[s.status] ?? COLOR.unknown;
    const isSuspect = suspect === s.id;
    return {
      id: s.id, position: POS[s.id] ?? { x: 0, y: 0 }, sourcePosition: Position.Right, targetPosition: Position.Left,
      data: { label: (
        <div className="text-left">
          <div className="flex items-center gap-2 font-medium"><span className="h-2 w-2 rounded-full" style={{ background: c }} />{s.name}</div>
          <div className="mt-1 text-[10px] text-slate-400">{s.status}{s.kind !== "database" && ` · err ${fmtPct(s.error_rate)} · p95 ${fmtMs(s.p95_latency_s)}`}</div>
          {isSuspect && <div className="mt-1 text-[10px] font-semibold text-red-400">suspected root cause</div>}
          {!isSuspect && affected?.includes(s.id) && <div className="mt-1 text-[10px] text-amber-400">affected</div>}
        </div>) },
      style: { background: "#111827", color: "#e5e7eb", border: `${isSuspect ? 2 : 1}px solid ${isSuspect ? "#ef4444" : c}`, borderRadius: 10, width: 200, fontSize: 12, cursor: onSelect ? "pointer" : "default" },
    };
  });
  const obs = new Set((observed ?? []).map((o) => `${o.source}>${o.target}`));
  const es: Edge[] = edges.map((e) => {
    const seen = obs.has(`${e.source}>${e.target}`);
    const isDb = e.target === "postgresql";
    return { id: `${e.source}-${e.target}`, source: e.source, target: e.target, animated: seen,
      label: isDb ? "configured (SQL)" : seen ? "observed + configured" : "configured only",
      labelStyle: { fill: "#94a3b8", fontSize: 10 }, labelBgStyle: { fill: "#0b1020" },
      style: { stroke: seen ? "#7c6cf6" : "#475569", strokeDasharray: seen || isDb ? undefined : "4 4" }, markerEnd: { type: MarkerType.ArrowClosed, color: "#7c6cf6" } };
  });
  return (
    <div style={{ height }} className="w-full rounded-lg border border-border bg-bg">
      <ReactFlow nodes={nodes} edges={es} fitView proOptions={{ hideAttribution: true }} nodesDraggable={false} nodesConnectable={false}
        onNodeClick={(_, n) => onSelect?.(n.id)} minZoom={0.4}>
        <Background color="#1e293b" gap={18} /><Controls showInteractive={false} />
      </ReactFlow>
    </div>);
}
