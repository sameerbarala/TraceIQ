import { EdgeLabelRenderer, ReactFlow, Background, Handle, Position, getSmoothStepPath, useReactFlow, useStore, type Edge, type EdgeProps, type Node, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Check, CircleHelp, CreditCard, Crosshair, Database, DoorOpen, OctagonAlert, Package, TriangleAlert, type LucideIcon } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";
import type { ServiceStatus } from "@/types";
import { cn, fmtMs, fmtPct } from "@/lib/utils";

const W = 232, H = 138;
const POS: Record<string, { x: number; y: number }> = { "api-gateway": { x: 0, y: 126 }, "order-service": { x: 318, y: 126 }, "payment-service": { x: 636, y: 0 }, postgresql: { x: 636, y: 252 } };
// On a phone the route runs down the screen, and the Order Service's own database line passes on the left.
const POS_NARROW: typeof POS = { "api-gateway": { x: 0, y: 0 }, "order-service": { x: 0, y: 184 }, "payment-service": { x: 44, y: 368 }, postgresql: { x: 0, y: 552 } };
const phone = window.matchMedia?.("(max-width: 639px)");
const usePhone = () => useSyncExternalStore((f) => { phone?.addEventListener("change", f); return () => phone?.removeEventListener("change", f); }, () => !!phone?.matches);
const ROLE: Record<string, [LucideIcon, string]> = {
  "api-gateway": [DoorOpen, "Store front door"], "order-service": [Package, "Saves each order"], "payment-service": [CreditCard, "Checks the card"], postgresql: [Database, "Stores everything"] };
// [pale fill, readable ink, outline, icon]
const STATE: Record<string, [string, string, string, LucideIcon]> = {
  healthy: ["#e8f1ea", "#3a6654", "#d8d1e3", Check], degraded: ["#fcebe1", "#8a4b2c", "#f1b99d", TriangleAlert], unavailable: ["#f9e6e8", "#98404c", "#d9828c", OctagonAlert],
  unknown: ["#f2f0f5", "#5d5a66", "#d8d1e3", CircleHelp], origin: ["#f9e6e8", "#98404c", "#d9828c", Crosshair] };
const LINE = { live: "#8d83c8", idle: "#cfc6e0", bad: "#d9828c" };

type StopData = { service: ServiceStatus; suspect: boolean; affected: boolean; clickable: boolean; narrow: boolean };
type LineData = { seen: boolean; label: string; bad: boolean };

function Stop({ data }: NodeProps<Node<StopData>>) {
  const { service: s, suspect, affected, clickable, narrow } = data;
  const [soft, ink, line, StateIcon] = suspect ? STATE.origin : STATE[s.status] ?? STATE.unknown;
  const [Icon, role] = ROLE[s.id] ?? [Package, s.kind];
  const dot = "!h-3 !w-3 !border-[2.5px] !border-brand !bg-white";
  return (
    <div className={cn("relative flex flex-col rounded-xl border-2 bg-white p-3.5 text-left shadow-card transition-[box-shadow,border-color]", clickable ? "cursor-pointer hover:shadow-lift" : "cursor-default", suspect && "ring-6 ring-bad-fill/20")} style={{ width: W, height: H, borderColor: line }}>
      {s.id !== "api-gateway" && (!narrow || s.id === "postgresql") && <Handle type="target" position={Position.Left} id="l" className={dot} />}
      {(s.id === "postgresql" || (narrow && s.id !== "api-gateway")) && <Handle type="target" position={Position.Top} id="t" className={dot} />}
      {suspect && <span className="absolute -top-4 right-3 rounded-md bg-bad px-2.5 py-1 text-[13px] font-extrabold leading-none text-white">Likely origin</span>}
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md" style={{ background: soft, color: ink }}><Icon className="h-[22px] w-[22px]" aria-hidden /></span>
        <div className="min-w-0 leading-tight"><div className="text-[17px] font-extrabold tracking-tight">{s.name}</div><div className="mt-0.5 text-sm text-muted">{role}</div></div>
      </div>
      <div className="mt-auto flex items-end justify-between gap-2 text-sm leading-tight">
        <b className="flex items-center gap-1.5" style={{ color: ink }}><StateIcon className="h-3.5 w-3.5" strokeWidth={2.8} aria-hidden />{affected && !suspect ? `${s.status}, affected` : s.status}</b>
        {s.kind !== "database" && !affected && <span className="text-right text-muted">{s.error_rate == null ? "no traffic" : `${fmtPct(s.error_rate)} errors`}{s.p95_latency_s != null && <><br />p95 {fmtMs(s.p95_latency_s)}</>}</span>}
      </div>
      {!narrow && (s.id === "order-service" || s.id === "api-gateway") ? <Handle type="source" position={Position.Right} id="r" className={dot} /> : null}
      {(s.id === "payment-service" || (narrow && s.id !== "postgresql")) && <Handle type="source" position={Position.Bottom} id="b" className={dot} />}
      {narrow && s.id === "order-service" && <Handle type="source" position={Position.Left} id="side" className={dot} />}
    </div>);
}

function Line({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data }: EdgeProps<Edge<LineData>>) {
  const [d, lx, ly] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 26 });
  const { seen, bad, label } = data!;
  return (
    <>
      <path d={d} fill="none" stroke={bad ? LINE.bad : seen ? LINE.live : LINE.idle} strokeWidth={bad ? 7 : seen ? 5 : 3.5} strokeLinecap="round" />
      {seen && <path d={d} fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeDasharray="1 11" className="trace-run" />}
      {label && <EdgeLabelRenderer><span className="absolute rounded-sm bg-white px-1.5 py-1 font-mono text-[12px] font-semibold leading-none text-ink-2" style={{ transform: `translate(-50%,-50%) translate(${lx}px,${ly - (Math.abs(sourceY - targetY) < 2 ? 20 : 0)}px)` }}>{label}</span></EdgeLabelRenderer>}
    </>);
}
const FIT = { padding: 0.05 };
/** Keeps the whole map in view when its card changes size. */
function Refit() {
  const { fitView } = useReactFlow();
  const size = useStore((s) => `${s.width}x${s.height}`);
  useEffect(() => { const t = setTimeout(() => fitView(FIT), 50); return () => clearTimeout(t); }, [size, fitView]);
  return null;
}
const nodeTypes = { stop: Stop };
const edgeTypes = { track: Line };

const Key = ({ color, children }: { color: string; children: string }) => <span className="flex items-center gap-2"><span className="h-1.5 w-7 rounded-full" style={{ background: color }} aria-hidden />{children}</span>;

export function DependencyGraph({ services, edges, observed, suspect, affected, onSelect, height = 380 }: {
  services: ServiceStatus[]; edges: { source: string; target: string; observed_in_traces?: boolean | null }[];
  observed?: { source: string; target: string; calls: number }[]; suspect?: string | null; affected?: string[]; onSelect?: (id: string) => void; height?: number;
}) {
  const narrow = usePhone();
  const pos = narrow ? POS_NARROW : POS;
  const nodes: Node[] = services.map((s) => ({ id: s.id, type: "stop", position: pos[s.id] ?? { x: 0, y: 260 }, width: W, height: H,
    data: { service: s, suspect: suspect === s.id, affected: !!affected?.includes(s.id), clickable: !!onSelect, narrow } }));
  const calls = new Map((observed ?? []).map((o) => [`${o.source}>${o.target}`, o.calls]));
  const down = new Set(services.filter((s) => s.status === "unavailable").map((s) => s.id));
  const es: Edge[] = edges.map((e) => {
    const n = calls.get(`${e.source}>${e.target}`);
    const skips = narrow && e.source === "order-service" && e.target === "postgresql";
    const vertical = !skips && (narrow || e.source === "payment-service");
    return { id: `${e.source}-${e.target}`, source: e.source, target: e.target, type: "track", sourceHandle: skips ? "side" : vertical ? "b" : "r", targetHandle: vertical ? "t" : "l",
      data: { seen: !!n, label: n ? `${n} calls` : e.target === "postgresql" ? "SQL" : "", bad: suspect === e.target || down.has(e.target) } };
  });
  return (
    <div className="overflow-hidden rounded-lg bg-[#f7f5fb]">
      <div className="overflow-x-auto"><div style={{ height: narrow ? 640 : height }} className="sm:min-w-[620px]">
        <ReactFlow key={String(narrow)} nodes={nodes} edges={es} nodeTypes={nodeTypes} edgeTypes={edgeTypes} fitView fitViewOptions={FIT} proOptions={{ hideAttribution: true }} nodesDraggable={false} nodesConnectable={false}
          panOnDrag={false} preventScrolling={false} zoomOnScroll={false} zoomOnPinch={false} zoomOnDoubleClick={false} onNodeClick={(_, n) => onSelect?.(n.id)} minZoom={0.3} maxZoom={1.1}>
          <Background color="#d9d1e9" gap={22} size={1.6} /><Refit />
        </ReactFlow></div></div>
      <div className="flex flex-wrap gap-x-6 gap-y-1.5 px-5 pb-4 text-[13px] text-ink-2">
        <Key color={LINE.live}>Calls seen in recent traces</Key><Key color={LINE.idle}>Connected, call count not available</Key><Key color={LINE.bad}>Leads to the problem</Key>
      </div>
    </div>);
}
