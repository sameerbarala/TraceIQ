import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, qs } from "@/services/api";
import { Card, CardHeader, Empty, ErrorState, Spinner, StatusBadge } from "@/components/ui";

export interface Checkout { trace_id: string; at: string; result: "paid" | "declined" | "failed" | "rejected" | "unknown"; reason: string | null; service: string | null; status_code: number; duration_ms: number | null }
interface Res { items: Checkout[]; source: { status: string; detail: string } }

export const useCheckouts = (minutes: number, limit: number) =>
  useQuery({ queryKey: ["checkouts", minutes, limit], queryFn: () => api<Res>(`/api/telemetry/checkouts${qs({ minutes, limit })}`), refetchInterval: 5000 });

const PLAIN: Record<Checkout["result"], string> = {
  paid: "Payment went through", declined: "Customer's card was declined. The store itself is working.", failed: "The store could not complete the order", rejected: "The store refused the request", unknown: "No payment result in the logs" };

export function RecentOrders({ minutes }: { minutes: number }) {
  const q = useCheckouts(minutes, 9);
  return (
    <Card><CardHeader title="Recent orders" subtitle="Every checkout in the ShopIQ store, read from its logs. Updates every 5 seconds." />
      {q.isLoading && <Spinner />}{q.isError && <div className="p-4"><ErrorState error={q.error} /></div>}
      {q.data && (q.data.items.length ? <ul className="divide-y divide-border/60">{q.data.items.map((o) => (
        <li key={o.trace_id}><Link to={`/app/telemetry?tab=traces&trace=${o.trace_id}`} className="grid grid-cols-[76px_84px_minmax(0,1fr)] items-center gap-x-3 px-5 py-3 text-sm hover:bg-[#f8f6fc] sm:grid-cols-[76px_84px_minmax(0,1fr)_auto]">
          <span className="font-mono text-xs text-muted">{new Date(o.at).toLocaleTimeString([], { hour12: false })}</span><span><StatusBadge s={o.result} /></span>
          <span className="min-w-0"><span className="block font-semibold">{PLAIN[o.result]}</span>{o.result === "failed" && o.reason && <span className="block truncate text-xs text-muted">{o.service}: {o.reason}</span>}</span>
          <span className="hidden whitespace-nowrap text-[13px] font-bold text-accent sm:inline">See its journey</span></Link></li>))}</ul>
        : q.data.source.status === "ok" || q.data.source.status === "empty" ? <Empty title="No orders in this time range">Place one in the store and it appears here.</Empty> : <Empty title={`Logs are ${q.data.source.status}`}>{q.data.source.detail}</Empty>)}
    </Card>);
}
