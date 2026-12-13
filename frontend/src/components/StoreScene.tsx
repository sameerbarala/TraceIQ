import { useSyncExternalStore, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export type StopId = "gateway" | "orders" | "payment" | "postgres";
export const STOPS: { id: StopId; name: string }[] = [
  { id: "gateway", name: "API Gateway" }, { id: "orders", name: "Order Service" }, { id: "payment", name: "Payment Service" }, { id: "postgres", name: "PostgreSQL" }];
// Each line runs from the caller to the service it calls, which is also the direction TraceIQ follows a failure.
const CALLS: [StopId, StopId][] = [["gateway", "orders"], ["orders", "payment"], ["payment", "postgres"], ["orders", "postgres"]];
// What each service would report when a given one breaks. Teaching illustration, labelled as such on the page.
const REPORTS: Record<StopId | "none", Record<StopId, string>> = {
  none: { gateway: "Taking orders", orders: "Saving orders", payment: "Charging test cards", postgres: "Accepting queries" },
  postgres: { gateway: "Checkout failed", orders: "Payment call failed", payment: "Database refused", postgres: "Stopped" },
  payment: { gateway: "Checkout failed", orders: "Payment unreachable", payment: "Stopped", postgres: "Accepting queries" },
  orders: { gateway: "Checkout failed", orders: "Stopped", payment: "No requests arriving", postgres: "Accepting queries" },
  gateway: { gateway: "Stopped", orders: "No requests arriving", payment: "No requests arriving", postgres: "Accepting queries" },
};

/** A failure is felt by everything that calls the broken service, directly or through another one. */
export function alarmed(broken: StopId | null): Set<StopId> {
  const hit = new Set<StopId>();
  if (!broken) return hit;
  const queue: StopId[] = [broken];
  while (queue.length) { const s = queue.pop()!; if (hit.has(s)) continue; hit.add(s); CALLS.forEach(([from, to]) => to === s && queue.push(from)); }
  return hit;
}

// Isometric drawing: x runs down to the right, y down to the left, z up.
type P3 = [number, number, number];
const iso = ([x, y, z]: P3) => [(x - y) * 0.866, (x + y) / 2 - z] as const;
const pts = (...p: P3[]) => p.map((q) => iso(q).map((n) => n.toFixed(1)).join(",")).join(" ");
const Face = ({ p, fill }: { p: P3[]; fill: string }) => <polygon points={pts(...p)} fill={fill} stroke={fill} strokeWidth="3" strokeLinejoin="round" />;
type Shade = [top: string, left: string, right: string];
function Box({ x, y, z, w, d, h, c }: { x: number; y: number; z: number; w: number; d: number; h: number; c: Shade }) {
  const X = x + w, Y = y + d, Z = z + h;
  return <><Face fill={c[1]} p={[[x, Y, z], [X, Y, z], [X, Y, Z], [x, Y, Z]]} /><Face fill={c[2]} p={[[X, y, z], [X, Y, z], [X, Y, Z], [X, y, Z]]} /><Face fill={c[0]} p={[[x, y, Z], [X, y, Z], [X, Y, Z], [x, Y, Z]]} /></>;
}

const PAPER: Shade = ["#ffffff", "#e9e3f6", "#cfc5e8"];
const INK = "#4d4379";
type Tone = { slab: Shade; mark: Shade; text: string };
const TONE: Record<"ok" | "warn" | "origin", Tone> = {
  ok: { slab: ["#dcebe2", "#a9cbbb", "#8bb8a5"], mark: ["#a5cbb9", "#8bb8a5", "#6fa18c"], text: "#3a6654" },
  warn: { slab: ["#fcebe1", "#f6cdb7", "#f1b99d"], mark: ["#f6c9b0", "#f1b99d", "#dd9c7c"], text: "#8a4b2c" },
  origin: { slab: ["#f9e6e8", "#e6a6ae", "#d9828c"], mark: ["#e59aa3", "#d9828c", "#b9606b"], text: "#98404c" } };

const Shop = ({ m }: { m: Shade }) => (
  <><Box x={-48} y={-46} z={0} w={96} d={76} h={74} c={PAPER} />
    <Box x={-40} y={-38} z={76} w={80} d={60} h={7} c={m} />
    <Face fill={INK} p={[[6, 31, 2], [34, 31, 2], [34, 31, 44], [6, 31, 44]]} /><Face fill="#b9aedd" p={[[-38, 31, 16], [-6, 31, 16], [-6, 31, 44], [-38, 31, 44]]} />
    <Face fill="#8d83c8" p={[[49, -30, 18], [49, 14, 18], [49, 14, 50], [49, -30, 50]]} />
    {[0, 1, 2, 3, 4, 5].map((i) => <Face key={i} fill={i % 2 ? "#ffffff" : m[1]} p={[[-51 + i * 17, 31, 70], [-34 + i * 17, 31, 70], [-34 + i * 17, 57, 50], [-51 + i * 17, 57, 50]]} />)}</>);
const Parcel = ({ x, y, z, s, h, m }: { x: number; y: number; z: number; s: number; h: number; m: Shade }) => {
  const a = x + s * 0.4, b = x + s * 0.6;
  return <><Box x={x} y={y} z={z} w={s} d={s} h={h} c={PAPER} /><Face fill={m[0]} p={[[a, y, z + h], [b, y, z + h], [b, y + s, z + h], [a, y + s, z + h]]} /><Face fill={m[1]} p={[[a, y + s, z + h], [b, y + s, z + h], [b, y + s, z + h * 0.55], [a, y + s, z + h * 0.55]]} /></>;
};
const Parcels = ({ m }: { m: Shade }) => <><Parcel x={-54} y={-54} z={0} s={60} h={50} m={m} /><Parcel x={-50} y={12} z={0} s={44} h={34} m={m} /><Parcel x={10} y={-34} z={0} s={50} h={42} m={m} /><Parcel x={-44} y={-46} z={52} s={42} h={34} m={m} /></>;
const CardMachine = ({ m }: { m: Shade }) => (
  <><Box x={-20} y={-58} z={0} w={40} d={5} h={92} c={m} /><Face fill="#ffffff" p={[[-20, -52, 66], [20, -52, 66], [20, -52, 78], [-20, -52, 78]]} />
    <Box x={-38} y={-46} z={0} w={76} d={102} h={34} c={PAPER} />
    <Face fill={INK} p={[[-27, -36, 35], [27, -36, 35], [27, -4, 35], [-27, -4, 35]]} /><Face fill={m[0]} p={[[-19, -24, 35], [8, -24, 35], [8, -17, 35], [-19, -17, 35]]} />
    {[0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => <Face key={`${r}${c}`} fill={r === 2 && c === 2 ? m[1] : "#b9aedd"} p={[[-26 + c * 20, 8 + r * 15, 35], [-14 + c * 20, 8 + r * 15, 35], [-14 + c * 20, 15 + r * 15, 35], [-26 + c * 20, 15 + r * 15, 35]]} />))}</>);
const Discs = ({ m }: { m: Shade }) => (
  <>{[0, 1, 2].map((i) => { const y = -i * 36, rx = 64, ry = 37, h = 28; return (
    <g key={i}><path d={`M${-rx} ${y - h}V${y}A${rx} ${ry} 0 0 0 ${rx} ${y}V${y - h}Z`} fill={PAPER[2]} /><path d={`M${-rx} ${y - h}V${y}A${rx} ${ry} 0 0 0 0 ${y + ry}V${y - h}Z`} fill={PAPER[1]} />
      <ellipse cy={y - h} rx={rx} ry={ry} fill={i === 2 ? "#ffffff" : m[1]} />{i === 2 && <ellipse cy={y - h} rx={rx * 0.6} ry={ry * 0.6} fill={m[0]} />}
      <circle cx="-36" cy={y + 14} r="5" fill={m[2]} /><circle cx="-20" cy={y + 20} r="5" fill={m[2]} /></g>); })}</>);
const ART: Record<StopId, (p: { m: Shade }) => ReactNode> = { gateway: Shop, orders: Parcels, payment: CardMachine, postgres: Discs };

// The same four services on one floor: spread across a wide screen, or stepping down a narrow one.
const WIDE = { box: "-150 -236 1080 546", at: { gateway: [0, 0], payment: [300, -300], orders: [300, 0], postgres: [600, -300] }, corner: [600, 0] };
const TALL = { box: "-140 -240 540 800", at: { gateway: [0, 0], orders: [300, 0], payment: [300, 300], postgres: [600, 300] }, corner: [600, 0] };
const S = 74, T = 20; // half width and thickness of a base

const phone = window.matchMedia?.("(max-width: 639px)");
export const usePhone = () => useSyncExternalStore((f) => { phone?.addEventListener("change", f); return () => phone?.removeEventListener("change", f); }, () => !!phone?.matches);

/** ShopIQ's real call graph drawn as a small model. With onBreak, each service is a button that shows how its failure would spread. */
export function StoreScene({ broken, onBreak, tall, className }: { broken: StopId | null; onBreak?: (id: StopId) => void; tall?: boolean; className?: string }) {
  const { box, at, corner } = tall ? TALL : WIDE;
  const hit = alarmed(broken), says = REPORTS[broken ?? "none"];
  const line = ([from, to]: [StopId, StopId]) => {
    const stops = [at[from], ...(from === "orders" && to === "postgres" ? [corner] : []), at[to]];
    return "M" + stops.map(([x, y]) => iso([x, y, -T]).join(" ")).join("L");
  };
  return (
    <svg viewBox={box} className={cn("overflow-visible", className)} role={onBreak ? "group" : "img"} aria-label="Model of the demo store's services: API Gateway, Order Service, Payment Service and PostgreSQL">
      <g aria-hidden fill="none" stroke="#8378bd" strokeWidth="1.5">{Array.from({ length: 41 }, (_, i) => (i - 20) * 100 + 50).map((n) => (
        <g key={n}><path d={`M${iso([n, -2000, -T]).join(" ")}L${iso([n, 2000, -T]).join(" ")}`} /><path d={`M${iso([-2000, n, -T]).join(" ")}L${iso([2000, n, -T]).join(" ")}`} /></g>))}</g>
      <g fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {CALLS.map((c) => <path key={c.join()} d={line(c)} stroke="#5c5196" strokeWidth="13" />)}
        {CALLS.map((c) => { const bad = hit.has(c[0]) && hit.has(c[1]); return (
          <g key={c.join() + bad + broken}><path d={line(c)} pathLength={1} stroke={bad ? "#f1b99d" : "#a79ddb"} strokeWidth="7" className={bad ? "trace-draw" : ""} />
            <path d={line(c)} stroke="#fff" strokeWidth="3" strokeDasharray="1 11" className="trace-run" /></g>); })}
      </g>
      {(Object.keys(at) as StopId[]).map((id) => {
        const origin = broken === id, tone = TONE[origin ? "origin" : hit.has(id) ? "warn" : "ok"], Art = ART[id];
        const name = STOPS.find((s) => s.id === id)!.name, [cx, cy] = iso([at[id][0], at[id][1], 0]);
        return (
          <g key={id} transform={`translate(${cx} ${cy})`} className={cn("scene-stop", onBreak && "cursor-pointer")} {...(onBreak && {
            role: "button", tabIndex: 0, "aria-pressed": origin, "aria-label": `Break ${name}`, onClick: () => onBreak(id),
            onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onBreak(id); } } })}>
            <polygon points={pts([-S, -S, -T - 10], [S + 12, -S, -T - 10], [S + 12, S + 12, -T - 10], [-S, S + 12, -T - 10])} fill="#5c5196" opacity="0.55" />
            {origin && <polygon points={pts([-S - 18, -S - 18, -T], [S + 18, -S - 18, -T], [S + 18, S + 18, -T], [-S - 18, S + 18, -T])} fill="none" stroke="#f9c9ce" strokeWidth="4" strokeLinejoin="round" className="origin-ring" />}
            <Box x={-S} y={-S} z={-T} w={S * 2} d={S * 2} h={T} c={tone.slab} />
            <g className="scene-lift"><g className={cn("scene-art", origin && "is-down")}><Art m={tone.mark} /></g>
              <g transform="translate(-108 -212)"><path d="M108 62V82" stroke="#fff" strokeWidth="4" strokeLinecap="round" />
                <rect width="216" height="64" rx="14" fill="#fff" className="scene-label" />
                <circle cx="24" cy="23" r="6.5" fill={tone.mark[1]} />
                <text x="40" y="29" fontSize="19" fontWeight="800" letterSpacing="-0.4" fill="#38363d">{name}</text>
                <text x="18" y="51" fontSize="15.5" fontWeight="700" fill={tone.text}>{says[id]}</text>
                {origin && <g aria-hidden><rect x="90" y="-20" width="116" height="28" rx="9" fill="#98404c" /><text x="148" y="-1" textAnchor="middle" fontSize="15" fontWeight="800" fill="#fff">Likely origin</text></g>}</g></g>
          </g>);
      })}
    </svg>);
}
