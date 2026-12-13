import { NavLink, Link, Outlet, useNavigate, Navigate, useLocation } from "react-router-dom";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { Activity, ClipboardList, FileText, LayoutDashboard, LogOut, Menu, Network, Scale, Server, Settings, TriangleAlert, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useAuth } from "@/features/auth/AuthContext";
import { Button, Spinner } from "@/components/ui";
import { api, qs } from "@/services/api";
import { cn } from "@/lib/utils";

const NAV = [
  { to: "/app", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/app/incidents", label: "Incidents", icon: TriangleAlert },
  { to: "/app/services", label: "Service map", icon: Network },
  { to: "/app/telemetry", label: "Telemetry", icon: Activity },
  { to: "/app/reports", label: "Reports", icon: FileText },
  { to: "/app/evaluation", label: "Evaluation", icon: Scale },
  { to: "/app/audit", label: "Audit log", icon: ClipboardList, perm: "audit.view" },
  { to: "/app/settings", label: "Settings", icon: Settings },
];

export function Logo({ className, onColor }: { className?: string; onColor?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5 text-[19px] font-extrabold tracking-[-0.03em]", className)}>
      <svg viewBox="0 0 32 32" className="h-8 w-8 shrink-0" aria-hidden><rect width="32" height="32" rx="9" fill={onColor ? "#fff" : "#766ab3"} />
        <path d="M9 9.5h5q4 0 4 4v5q0 4 4 4" fill="none" stroke={onColor ? "#766ab3" : "#fff"} strokeWidth="2.8" strokeLinecap="round" />
        <circle cx="9" cy="9.5" r="3.2" fill={onColor ? "#766ab3" : "#fff"} /><circle cx="22.6" cy="22.5" r="4.4" fill={onColor ? "#d9828c" : "#f3c3c8"} stroke="#fff" strokeWidth="2" /></svg>
      TraceIQ
    </span>);
}

function OpenIncidents() {
  // Same key and endpoint as the dashboard's default view, so the two share one request.
  const q = useQuery({ queryKey: ["dashboard", 60, ""], queryFn: () => api<{ incidents?: { active: number } }>(`/api/dashboard${qs({ minutes: 60, service: "" })}`), refetchInterval: 30000 });
  const n = q.data?.incidents?.active;
  if (n == null) return null;
  return (
    <Link to="/app/incidents" className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] font-bold hover:bg-lavender">
      {n ? <TriangleAlert className="h-4 w-4 text-warn" aria-hidden /> : <span className="h-2.5 w-2.5 rounded-full bg-ok-fill" aria-hidden />}{n === 0 ? "No open incidents" : `${n} open ${n === 1 ? "incident" : "incidents"}`}</Link>);
}

export function ProtectedLayout() {
  const { me, loading, logout, can, expired } = useAuth();
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const loc = useLocation();
  if (loading) return <Spinner label="Checking session…" />;
  if (!me) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search, expired }} />;
  const links = NAV.filter((n) => !n.perm || can(n.perm));
  const side = (<>
    <nav className="grid gap-1 px-3" aria-label="Main">
      {links.map(({ to, label, icon: Icon, end }) => (
        <NavLink key={to} to={to} end={end} onClick={() => setOpen(false)}
          className={({ isActive }) => cn("flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-bold transition-colors", isActive ? "bg-primary text-white" : "text-ink-2 hover:bg-white/70 hover:text-fg")}>
          <Icon className="h-[18px] w-[18px]" strokeWidth={2.1} aria-hidden />{label}
        </NavLink>))}
    </nav>
    <div className="mt-auto grid gap-3 px-5 pb-5 pt-6 text-[13px]">
      <div className="flex items-center gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-white/80 text-accent"><Server className="h-[18px] w-[18px]" aria-hidden /></span>
        <div className="leading-tight"><div className="font-bold">ShopIQ</div><div className="text-ink-2">Demo store workspace</div></div></div>
      <NavLink to="/app/profile" onClick={() => setOpen(false)} title="My profile: name and password"
        className={({ isActive }) => cn("-mx-2 flex items-center gap-3 rounded-md px-2 py-1.5 transition-colors", isActive ? "bg-white/80" : "hover:bg-white/60")}>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand/30 text-sm font-extrabold text-[#554b92]" aria-hidden>{me.user.display_name.trim()[0]?.toUpperCase()}</span>
        <div className="min-w-0 leading-tight"><div className="truncate font-bold">{me.user.display_name}</div><div className="text-ink-2"><span className="capitalize">{me.user.role}</span> · My profile</div></div></NavLink>
    </div></>);
  return (
    <div className="flex min-h-full">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col overflow-y-auto bg-lavender lg:flex">
        <Link to="/app" className="mb-6 w-fit px-5 pt-5"><Logo /></Link>{side}
      </aside>
      {open && <div className="fixed inset-0 z-40 lg:hidden"><div className="absolute inset-0 bg-[#4a4466]/35" onClick={() => setOpen(false)} />
        <aside className="relative flex h-full w-64 flex-col overflow-y-auto bg-lavender"><div className="mb-4 flex items-center justify-between px-5 pt-4"><Logo />
          <Button variant="ghost" size="icon" className="hover:bg-white/70" onClick={() => setOpen(false)} aria-label="Close menu"><X className="h-4 w-4" /></Button></div>{side}</aside></div>}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="z-30 flex min-h-16 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border/70 bg-bg px-4 py-2.5 md:sticky md:top-0 md:px-8">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu"><Menu className="h-5 w-5" /></Button>
          <Link to="/app" className="md:hidden"><Logo /></Link>
          <div className="hidden items-center gap-3 md:mr-auto md:flex md:-ml-2 lg:ml-0"><OpenIncidents />
            <span className="hidden h-5 w-px bg-border xl:block" aria-hidden /><span className="hidden text-[13px] text-muted xl:inline">Environment <b className="font-bold text-fg">ShopIQ test lab</b></span></div>
          <div className="ml-auto flex items-center gap-2 md:order-last md:ml-0">
            <Button variant="ghost" size="sm" onClick={async () => { await logout(); nav("/login"); }}><LogOut className="h-4 w-4" />Sign out</Button>
          </div>
          <div id="topbar-slot" className="flex flex-wrap items-center gap-2 empty:hidden" />
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 pb-12 pt-6 md:px-8 md:pt-8"><Outlet /></main>
      </div>
    </div>);
}

/** Puts a page's time range and filters in the top bar. */
export function TopbarSlot({ children }: { children: React.ReactNode }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => setEl(document.getElementById("topbar-slot")), []);
  return el && createPortal(children, el);
}

export const PageHeader = ({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: React.ReactNode }) => (
  <div className="mb-7 flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
    <div className="min-w-0"><h1 className="text-[28px] font-extrabold leading-tight tracking-[-0.03em] md:text-[34px]">{title}</h1>{subtitle && <p className="mt-1.5 max-w-3xl text-[15px] leading-relaxed text-muted">{subtitle}</p>}</div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </div>);
