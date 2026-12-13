import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { api } from "@/services/api";
import { PageHeader } from "@/components/Layout";
import { Badge, Button, Card, CardBody, CardHeader, ErrorState, Field, Input } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthContext";
import { passwordProblems } from "@/pages/Auth";

/** The signed-in person's own account: name and password. Opened from the name at the bottom of the side menu. */
export function ProfilePage() {
  const { me, refresh } = useAuth();
  const [name, setName] = useState(me!.user.display_name);
  const [pw, setPw] = useState({ current_password: "", new_password: "" });
  const prof = useMutation({ mutationFn: () => api("/api/auth/profile", { method: "PATCH", body: { display_name: name } }), onSuccess: refresh });
  const chg = useMutation({ mutationFn: () => api("/api/auth/change-password", { method: "POST", body: pw }), onSuccess: () => setPw({ current_password: "", new_password: "" }) });
  return (
    <>
      <PageHeader title="My profile" subtitle="Your name, role and password." />
      <div className="grid gap-5 lg:grid-cols-2">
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
      </div>
    </>);
}
