import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, qs } from "@/services/api";
import { PageHeader } from "@/components/Layout";
import { Badge, Button, Card, CardBody, CardHeader, ErrorState, Field, Input, Pager, Select, Spinner, StatusBadge } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthContext";
import type { Page, User } from "@/types";
import { fmtTime } from "@/lib/utils";
import { passwordProblems } from "@/pages/Auth";

interface Status { gemini: { configured: boolean; model: string; reachable: boolean | null; detail: string | null }; connectivity: Record<string, string>; limits: Record<string, number>; pricing: Record<string, number | null>; session_ttl_minutes: number; cookie_secure: boolean }

export function SettingsPage() {
  const { me, can, refresh } = useAuth();
  const st = useQuery({ queryKey: ["settings"], queryFn: () => api<Status>("/api/settings/status") });
  const [name, setName] = useState(me!.user.display_name);
  const [pw, setPw] = useState({ current_password: "", new_password: "" });
  const prof = useMutation({ mutationFn: () => api("/api/auth/profile", { method: "PATCH", body: { display_name: name } }), onSuccess: refresh });
  const chg = useMutation({ mutationFn: () => api("/api/auth/change-password", { method: "POST", body: pw }), onSuccess: () => setPw({ current_password: "", new_password: "" }) });
  return (
    <>
      <PageHeader title="Settings" subtitle="Profile, security and system status. The Gemini API key is never sent to the browser." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card><CardHeader title="Profile" /><CardBody className="grid gap-3">
          <Field label="Email"><Input value={me!.user.email} disabled /></Field>
          <Field label="Display name"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></Field>
          <div className="flex items-center gap-3"><Button onClick={() => prof.mutate()} loading={prof.isPending}>Save</Button>{prof.isSuccess && <span className="text-xs text-ok">Saved</span>}<Badge t="primary">role: {me!.user.role}</Badge></div>
          {prof.isError && <ErrorState error={prof.error} />}</CardBody></Card>
        <Card><CardHeader title="Change password" subtitle="Signs out your other sessions" /><CardBody className="grid gap-3">
          <Field label="Current password"><Input type="password" autoComplete="current-password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} /></Field>
          <Field label="New password" hint={pw.new_password && passwordProblems(pw.new_password).length ? `Needs ${passwordProblems(pw.new_password).join(", ")}` : "10+ characters, letter and number"}>
            <Input type="password" autoComplete="new-password" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} /></Field>
          <div className="flex items-center gap-3"><Button onClick={() => chg.mutate()} loading={chg.isPending} disabled={!pw.current_password || passwordProblems(pw.new_password).length > 0}>Change password</Button>{chg.isSuccess && <span className="text-xs text-ok">Password changed</span>}</div>
          {chg.isError && <ErrorState error={chg.error} />}</CardBody></Card>
        <Card><CardHeader title="System status" />{st.isLoading ? <Spinner /> : st.isError ? <ErrorState error={st.error} /> : <CardBody className="grid gap-2 text-sm">
          <div className="flex justify-between"><span>Gemini API key</span><StatusBadge s={st.data!.gemini.configured ? "ok" : "unavailable"} /></div>
          <div className="flex justify-between"><span>Configured model</span><code>{st.data!.gemini.model}</code></div>
          <div className="flex justify-between"><span>Gemini connectivity</span>{st.data!.gemini.reachable == null ? <span className="text-xs text-muted">{can("users.manage") ? "not checked" : "admin only"}</span> : <StatusBadge s={st.data!.gemini.reachable ? "reachable" : "unavailable"} />}</div>
          {st.data!.gemini.detail && <p className="text-xs text-muted">{st.data!.gemini.detail}</p>}
          <div className="mt-2 border-t border-border pt-2">{Object.entries(st.data!.connectivity).map(([k, v]) => <div key={k} className="flex justify-between py-0.5"><span>{k}</span><span className={v === "ok" || v === "mounted" ? "text-ok" : "text-bad"}>{v}</span></div>)}</div>
          <div className="mt-2 border-t border-border pt-2 text-xs text-muted">{Object.entries(st.data!.limits).map(([k, v]) => <div key={k} className="flex justify-between"><span>{k}</span><span>{v}</span></div>)}
            <div className="flex justify-between"><span>pricing (USD / 1M tokens)</span><span>{st.data!.pricing.input_per_mtok ?? "not set"} / {st.data!.pricing.output_per_mtok ?? "not set"}</span></div>
            <div className="flex justify-between"><span>session TTL</span><span>{st.data!.session_ttl_minutes} min</span></div></div>
        </CardBody>}</Card>
        {can("users.manage") && <UserAdmin />}
      </div>
    </>);
}

function UserAdmin() {
  const qc = useQueryClient();
  const { me } = useAuth();
  const [page, setPage] = useState(1);
  const [reset, setReset] = useState<Record<string, string>>({});
  const q = useQuery({ queryKey: ["users", page], queryFn: () => api<Page<User>>(`/api/admin/users${qs({ page, page_size: 10 })}`) });
  const m = useMutation({ mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => api(`/api/admin/users/${id}`, { method: "PATCH", body }), onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] }) });
  return (
    <Card className="lg:col-span-2"><CardHeader title="User management" subtitle="Assign roles, deactivate accounts, administrator-assisted password reset (no email provider configured)" />
      {m.isError && <div className="p-4"><ErrorState error={m.error} /></div>}
      {q.isLoading ? <Spinner /> : q.isError ? <ErrorState error={q.error} /> : <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-xs text-muted"><tr className="border-b border-border">
        {["User", "Role", "Active", "Last login", "Reset password"].map((h) => <th key={h} className="px-4 py-2 font-medium">{h}</th>)}</tr></thead>
        <tbody>{q.data!.items.map((u) => <tr key={u.id} className="border-b border-border/50"><td className="px-4 py-2">{u.display_name}<div className="text-xs text-muted">{u.email}</div></td>
          <td className="px-4 py-2"><Select value={u.role} disabled={u.id === me!.user.id} onChange={(e) => m.mutate({ id: u.id, body: { role: e.target.value } })}><option>viewer</option><option>engineer</option><option>admin</option></Select></td>
          <td className="px-4 py-2"><Button size="sm" variant={u.is_active ? "secondary" : "success"} disabled={u.id === me!.user.id} onClick={() => m.mutate({ id: u.id, body: { is_active: !u.is_active } })}>{u.is_active ? "Deactivate" : "Activate"}</Button></td>
          <td className="px-4 py-2 text-xs text-muted">{fmtTime(u.last_login_at)}</td>
          <td className="px-4 py-2"><div className="flex gap-2"><Input type="password" placeholder="new password" className="w-40" value={reset[u.id] ?? ""} onChange={(e) => setReset({ ...reset, [u.id]: e.target.value })} />
            <Button size="sm" variant="secondary" disabled={!reset[u.id] || passwordProblems(reset[u.id]).length > 0} onClick={() => { m.mutate({ id: u.id, body: { reset_password: reset[u.id] } }); setReset({ ...reset, [u.id]: "" }); }}>Set</Button></div></td></tr>)}</tbody></table>
        <div className="px-4"><Pager page={q.data!.page} pageSize={q.data!.page_size} total={q.data!.total} onPage={setPage} /></div></div>}
    </Card>);
}

export function AuditLog() {
  const { can } = useAuth();
  const [f, setF] = useState({ action: "", page: 1 });
  const q = useQuery({ queryKey: ["audit", f], queryFn: () => api<{ items: { id: number; user_email: string | null; action: string; target_type: string | null; target_id: string | null; details: Record<string, unknown>; ip: string | null; created_at: string }[]; total: number; page: number; page_size: number }>(`/api/audit${qs({ ...f, page_size: 50 })}`), enabled: can("audit.view") });
  if (!can("audit.view")) return <ErrorState error={new Error("Audit history is restricted to administrators.")} />;
  return (
    <>
      <PageHeader title="Audit log" subtitle="Every authentication event, human decision, lab operation and benchmark." actions={
        <Select value={f.action} onChange={(e) => setF({ action: e.target.value, page: 1 })} aria-label="Action filter"><option value="">All actions</option>
          {["auth.", "incident.", "investigation.", "review.", "recovery.", "lab.", "evaluation.", "admin."].map((a) => <option key={a} value={a}>{a}*</option>)}</Select>} />
      <Card>{q.isLoading ? <Spinner /> : q.isError ? <ErrorState error={q.error} /> : <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-xs text-muted"><tr className="border-b border-border">
        {["Time", "User", "Action", "Target", "Details"].map((h) => <th key={h} className="px-4 py-2 font-medium">{h}</th>)}</tr></thead>
        <tbody>{q.data!.items.map((a) => <tr key={a.id} className="border-b border-border/50"><td className="whitespace-nowrap px-4 py-2 text-xs text-muted">{fmtTime(a.created_at)}</td><td className="px-4 py-2 text-xs">{a.user_email ?? "system"}</td>
          <td className="px-4 py-2"><Badge t="muted">{a.action}</Badge></td><td className="px-4 py-2 text-xs text-muted">{a.target_type} {a.target_id?.slice(0, 10)}</td><td className="max-w-md truncate px-4 py-2 font-mono text-xs text-muted">{JSON.stringify(a.details)}</td></tr>)}</tbody></table>
        <div className="px-4"><Pager page={q.data!.page} pageSize={q.data!.page_size} total={q.data!.total} onPage={(p) => setF({ ...f, page: p })} /></div></div>}</Card>
    </>);
}
