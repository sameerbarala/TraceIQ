import { NavLink, Outlet, useNavigate, Navigate, useLocation } from "react-router-dom";
import { Activity, AlertOctagon, BarChart3, FileText, FlaskConical, Gauge, LogOut, Menu, Network, Settings, ScrollText, X } from "lucide-react";
import { useState } from "react";
import { useAuth } from "@/features/auth/AuthContext";
import { Badge, Button, Spinner } from "@/components/ui";
import { cn } from "@/lib/utils";

const NAV = [
  { to: "/app", label: "Dashboard", icon: Gauge, end: true },
  { to: "/app/incidents", label: "Incidents", icon: AlertOctagon },
  { to: "/app/services", label: "Service map", icon: Network },
  { to: "/app/telemetry", label: "Telemetry", icon: Activity },
  { to: "/app/reports", label: "Reports", icon: FileText },
  { to: "/app/evaluation", label: "Evaluation", icon: BarChart3 },
  { to: "/app/lab", label: "Fault lab", icon: FlaskConical, perm: "lab" },
  { to: "/app/audit", label: "Audit log", icon: ScrollText, perm: "audit.view" },
  { to: "/app/settings", label: "Settings", icon: Settings },
];

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 font-semibold tracking-tight", className)}>
      <svg viewBox="0 0 32 32" className="h-7 w-7" aria-hidden><rect width="32" height="32" rx="7" fill="#1e1b4b" /><circle cx="9" cy="22" r="3" fill="#818cf8" /><circle cx="16" cy="10" r="3" fill="#60a5fa" /><circle cx="23" cy="20" r="3" fill="#f87171" /><path d="M9 22 16 10 23 20" stroke="#a5b4fc" strokeWidth="2" fill="none" /></svg>
      Trace<span className="text-[#a99ffb]">IQ</span>
    </span>);
}

export function ProtectedLayout() {
  const { me, loading, logout, can, expired } = useAuth();
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const loc = useLocation();
  if (loading) return <Spinner label="Checking session…" />;
  if (!me) return <Navigate to="/login" replace state={{ from: loc.pathname, expired }} />;
  const links = NAV.filter((n) => !n.perm || can(n.perm));
  const side = (
    <nav className="flex flex-col gap-1 p-3" aria-label="Main">
      {links.map((n) => (
        <NavLink key={n.to} to={n.to} end={n.end} onClick={() => setOpen(false)}
          className={({ isActive }) => cn("flex items-center gap-3 rounded-md px-3 py-2 text-sm", isActive ? "bg-primary/15 text-fg" : "text-muted hover:bg-surface-2 hover:text-fg")}>
          <n.icon className="h-4 w-4" />{n.label}</NavLink>))}
    </nav>);
  return (
    <div className="flex min-h-full">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-border bg-surface lg:flex">
        <div className="px-5 py-4"><Logo /></div>{side}
        <div className="mt-auto border-t border-border p-4 text-xs text-muted">Workspace: <span className="text-fg">ShopIQ demo lab</span></div>
      </aside>
      {open && <div className="fixed inset-0 z-40 lg:hidden"><div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
        <aside className="relative h-full w-64 bg-surface"><div className="flex items-center justify-between px-5 py-4"><Logo />
          <Button variant="ghost" size="icon" onClick={() => setOpen(false)} aria-label="Close menu"><X className="h-4 w-4" /></Button></div>{side}</aside></div>}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-border bg-bg/90 px-4 backdrop-blur">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu"><Menu className="h-5 w-5" /></Button>
          <div className="lg:hidden"><Logo /></div>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <span className="hidden text-muted sm:inline">{me.user.display_name}</span><Badge t="primary">{me.user.role}</Badge>
            <Button variant="ghost" size="sm" onClick={async () => { await logout(); nav("/login"); }}><LogOut className="h-4 w-4" />Sign out</Button>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 md:p-6"><Outlet /></main>
      </div>
    </div>);
}

export const PageHeader = ({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: React.ReactNode }) => (
  <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
    <div><h1 className="text-xl font-semibold tracking-tight">{title}</h1>{subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}</div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </div>);
