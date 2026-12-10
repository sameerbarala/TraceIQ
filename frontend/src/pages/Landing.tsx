import { Link } from "react-router-dom";
import { Activity, ArrowRight, BrainCircuit, CheckCircle2, FileSearch, GitBranch, Lock, Network, ShieldCheck, UserCheck } from "lucide-react";
import { Logo } from "@/components/Layout";
import { Button, Card } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthContext";

const features = [
  { icon: Activity, t: "Real telemetry collection", d: "Structured logs, Prometheus metrics and OpenTelemetry traces gathered automatically for the incident window." },
  { icon: Network, t: "Dependency-aware evidence ranking", d: "DER scores evidence by dependency distance, failure propagation, shared trace IDs, timing and severity." },
  { icon: BrainCircuit, t: "Structured Gemini hypotheses", d: "Google Gemini returns ranked, schema-validated root-cause hypotheses that cite evidence IDs." },
  { icon: FileSearch, t: "Independent evidence validation", d: "Every cited ID is checked for existence, time window and component relation; ignored contradictions are flagged." },
  { icon: ShieldCheck, t: "Read-only diagnostics", d: "A fixed allowlist of health, connectivity and metric checks. No shell, no SQL, no arbitrary network access." },
  { icon: UserCheck, t: "Human-controlled decisions", d: "Engineers confirm, correct or reject diagnoses. Recovery needs a separate approval and fresh verification." },
];
const steps = ["Engineer reports an incident", "TraceIQ collects logs, metrics, traces", "Redaction + correlation + DER ranking",
  "Gemini proposes ranked hypotheses", "Evidence validated, read-only checks run", "Engineer reviews; recovery approved separately; verified"];

export function Landing() {
  const { me } = useAuth();
  return (
    <div className="min-h-full">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <Logo className="text-lg" />
        <nav className="flex items-center gap-2">
          <a href="#how" className="hidden px-3 text-sm text-muted hover:text-fg sm:inline">How it works</a>
          <a href="#features" className="hidden px-3 text-sm text-muted hover:text-fg sm:inline">Features</a>
          {me ? <Link to="/app"><Button>Open dashboard</Button></Link> : <><Link to="/login"><Button variant="ghost">Log in</Button></Link><Link to="/register"><Button>Get started</Button></Link></>}
        </nav>
      </header>
      <section className="mx-auto max-w-6xl px-6 pb-16 pt-12 md:pt-20">
        <p className="text-sm font-medium text-[#a99ffb]">Trace the Failure. Discover the Cause.</p>
        <h1 className="mt-3 max-w-3xl text-4xl font-semibold leading-tight tracking-tight md:text-5xl">One failure. Multiple alerts. Find where it began.</h1>
        <p className="mt-5 max-w-2xl text-lg text-muted">Investigate cloud-native incidents using Google Gemini, service dependency analysis and verifiable system evidence.</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link to={me ? "/app" : "/register"}><Button size="lg">Get started <ArrowRight className="h-4 w-4" /></Button></Link>
          <Link to="/login" state={{ demo: true }}><Button size="lg" variant="secondary">Judge demo login</Button></Link>
        </div>
        <Card className="mt-12 overflow-hidden p-6">
          <div className="grid items-center gap-4 text-sm md:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr]">
            {[["API Gateway", "502 checkout failed", "warn"], ["Order Service", "payment call failed", "warn"], ["Payment Service", "DB connection refused", "warn"], ["PostgreSQL", "probable origin", "bad"]].map(([n, s, t], i) => (
              <div key={n} className="contents">
                {i > 0 && <ArrowRight className="mx-auto hidden h-4 w-4 text-muted md:block" />}
                <div className={`rounded-lg border p-3 ${t === "bad" ? "border-bad/50 bg-bad/10" : "border-warn/40 bg-warn/5"}`}><div className="font-medium">{n}</div><div className="text-xs text-muted">{s}</div></div>
              </div>))}
          </div>
          <p className="mt-4 text-xs text-muted">Illustration of failure propagation: callers report symptoms; TraceIQ looks for the deepest dependency that explains them.</p>
        </Card>
      </section>
      <section className="border-y border-border bg-surface/50"><div className="mx-auto grid max-w-6xl gap-10 px-6 py-14 md:grid-cols-2">
        <div><h2 className="text-2xl font-semibold">The problem</h2><p className="mt-3 text-muted">In a microservice system one failing dependency makes every caller report errors. The gateway shows a checkout failure while the real cause is a database outage three hops away. Engineers lose time reading logs, metrics and traces across services to find where the failure began.</p></div>
        <div><h2 className="text-2xl font-semibold">Our approach</h2><p className="mt-3 text-muted">TraceIQ focuses on root-cause localization. It collects real telemetry, ranks evidence with the service dependency graph, asks Gemini for structured hypotheses, verifies every citation independently and keeps humans in charge of diagnosis and recovery. Uncertainty is reported, not hidden.</p></div>
      </div></section>
      <section id="features" className="mx-auto max-w-6xl px-6 py-14"><h2 className="text-2xl font-semibold">Core features</h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{features.map((f) => (
          <Card key={f.t} className="p-5"><f.icon className="h-5 w-5 text-[#a99ffb]" /><h3 className="mt-3 font-medium">{f.t}</h3><p className="mt-1.5 text-sm text-muted">{f.d}</p></Card>))}</div></section>
      <section id="how" className="mx-auto max-w-6xl px-6 pb-14"><h2 className="text-2xl font-semibold">How it works</h2>
        <ol className="mt-6 grid gap-3 md:grid-cols-3">{steps.map((s, i) => (
          <li key={s} className="flex gap-3 rounded-lg border border-border bg-surface p-4 text-sm"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/20 text-xs text-[#a99ffb]">{i + 1}</span>{s}</li>))}</ol></section>
      <section className="mx-auto max-w-6xl px-6 pb-14"><div className="grid gap-6 md:grid-cols-2">
        <Card className="p-6"><h2 className="text-lg font-semibold">Benefits</h2><ul className="mt-3 space-y-2 text-sm text-muted">
          {["Less manual log, metric and trace correlation", "Clickable evidence behind every hypothesis", "Explicit uncertainty and inconclusive results", "Measured against a single-prompt Gemini baseline", "Runs locally with Docker Compose on a laptop"].map((b) => <li key={b} className="flex gap-2"><CheckCircle2 className="h-4 w-4 shrink-0 text-ok" />{b}</li>)}</ul></Card>
        <Card className="p-6"><h2 className="text-lg font-semibold">Technology</h2><div className="mt-3 flex flex-wrap gap-2 text-xs">
          {["React + TypeScript", "FastAPI", "Google Gemini (google-genai)", "SQLite + SQLAlchemy", "PostgreSQL", "OpenTelemetry", "Jaeger", "Prometheus", "Docker Compose", "Argon2id sessions"].map((t) => <span key={t} className="rounded-full border border-border px-2.5 py-1 text-muted">{t}</span>)}</div>
          <p className="mt-4 flex items-center gap-2 text-xs text-muted"><Lock className="h-3.5 w-3.5" />Read-only investigation · no Docker socket · secrets redacted before AI analysis</p></Card>
      </div></section>
      <footer className="border-t border-border"><div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-6 text-xs text-muted">
        <span className="flex items-center gap-2"><GitBranch className="h-3.5 w-3.5" />TraceIQ · Team HexaCore · BMS Institute of Technology and Management · CODERED'26 (PS02)</span>
        <span>Prototype for evaluation. Not production-hardened.</span></div></footer>
    </div>);
}
