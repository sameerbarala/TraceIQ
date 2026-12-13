import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Ban, Check, Database, UserCheck } from "lucide-react";
import { Logo } from "@/components/Layout";
import { STOPS, StoreScene, alarmed, usePhone, type StopId } from "@/components/StoreScene";
import { Button, buttonClass } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthContext";
import { cn } from "@/lib/utils";

const steps: [string, string][] = [
  ["Report", "An engineer says what is wrong and when it started."],
  ["Collect", "TraceIQ gathers logs, metrics and traces, and hides secrets."],
  ["Rank", "Evidence is scored along the service map."],
  ["Explain", "Gemini proposes causes and cites evidence for each."],
  ["Check", "TraceIQ verifies every citation and runs safe checks."],
  ["Decide", "A person approves the fix, then it is tested again."],
];
// Small pieces of the real product, drawn still. The check names are the ones the backend allows.
const chip = "rounded-sm border px-2 py-1 font-mono text-[13px] font-semibold leading-none";
const limits: { title: string; text: string; tint: string; wide?: boolean; art: ReactNode }[] = [
  { title: "No commands", text: "Gemini cannot run shell commands or scripts. It can only suggest checks from a short, fixed, read-only list.", tint: "bg-lavender", wide: true,
    art: <div className="grid gap-2 sm:grid-cols-2">{["Database availability", "Service health", "Recent error logs", "Dependency connectivity", "Service metrics", "Error and latency patterns"].map((t) => (
      <span key={t} className="flex items-center gap-2.5 rounded-md bg-surface px-4 py-3 text-[15px] font-bold"><Check className="h-4 w-4 text-ok" strokeWidth={3} />{t}</span>))}
      <span className="flex items-center gap-2.5 rounded-md border-2 border-dashed border-[#c5bbdb] px-4 py-2.5 text-[15px] font-bold text-ink-2 sm:col-span-2"><Ban className="h-4 w-4" strokeWidth={2.6} />Anything else is refused</span></div> },
  { title: "No database writes", text: "Gemini cannot run SQL. TraceIQ's own database check only reads.", tint: "bg-powder",
    art: <div className="flex items-end gap-5"><span className="flex h-[104px] w-[104px] items-center justify-center rounded-xl bg-surface text-info"><Database className="h-12 w-12" strokeWidth={1.6} /></span>
      <span className="grid gap-2 text-[15px] font-bold"><span className="flex items-center gap-2 text-ok"><Check className="h-4 w-4" strokeWidth={3} />Read</span><span className="flex items-center gap-2 text-ink-2"><Ban className="h-4 w-4" strokeWidth={2.6} />Change</span><span className="flex items-center gap-2 text-ink-2"><Ban className="h-4 w-4" strokeWidth={2.6} />Delete</span></span></div> },
  { title: "Evidence citations checked", text: "Every cause must cite evidence. Citations that fail the check are crossed out.", tint: "bg-sage",
    art: <div className="rounded-xl bg-surface p-5"><span className="text-[13px] font-bold">Supporting evidence</span><span className="mt-3 flex flex-wrap gap-2">{["E001", "E004", "E005", "E006", "E008"].map((c, i) => <span key={c} className={cn(chip, i ? "border-ok-fill bg-ok-soft text-ok" : "border-border bg-surface-2 text-muted line-through")}>{c}</span>)}</span></div> },
  { title: "Human approval required", text: "An engineer confirms the diagnosis. Recovery then needs a second, separate approval.", tint: "bg-[#fdf0e8]", wide: true,
    art: <div className="rounded-xl bg-surface p-5 sm:flex sm:items-center sm:justify-between sm:gap-6"><span className="flex items-center gap-4"><span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-warn-soft text-warn"><UserCheck className="h-6 w-6" /></span><span className="text-lg font-extrabold leading-tight tracking-tight">Recovery approval required</span></span>
      <span className="mt-4 flex gap-2 sm:mt-0"><span className={buttonClass({}, "cursor-default hover:bg-primary")}>Approve</span><span className={buttonClass({ variant: "danger" }, "cursor-default hover:bg-surface")}>Block</span></span></div> },
];
const display = "font-extrabold leading-[1.02] tracking-[-0.045em]";

export function Landing() {
  const { me } = useAuth();
  // The store opens healthy, then its database stops, so the first thing a visitor sees is a failure spreading.
  const [broken, setBroken] = useState<StopId | null>(null);
  const opening = useRef<number>(undefined);
  useEffect(() => { opening.current = window.setTimeout(() => setBroken("postgres"), 1400); return () => clearTimeout(opening.current); }, []);
  const choose = (id: StopId | null) => { clearTimeout(opening.current); setBroken(id); };
  const narrow = usePhone();
  const alerts = alarmed(broken).size;
  return (
    <div className="min-h-full overflow-x-clip bg-bg">
      <div className="relative flex flex-col overflow-clip bg-primary text-white lg:min-h-[min(100svh,1000px)]">
        <header className="relative z-10 mx-auto flex w-full max-w-[1360px] items-center justify-between gap-4 px-6 py-5">
          <Logo onColor className="text-[22px]" />
          <nav className="flex items-center gap-1 text-[15px] font-bold">
            <a href="#proof" className="hidden rounded-md px-3 py-2 hover:bg-primary-hover md:inline">See a real case</a>
            <a href="#how" className="hidden rounded-md px-3 py-2 hover:bg-primary-hover md:inline">How it works</a>
            <Link to={me ? "/app" : "/login"} className={buttonClass({ variant: "secondary" }, "ml-2 border-white")}>{me ? "Open dashboard" : "Log in"}</Link>
          </nav>
        </header>

        <section className="relative z-10 mx-auto grid w-full max-w-[1360px] gap-x-10 gap-y-7 px-6 pt-5 sm:pt-8 lg:grid-cols-[minmax(0,1fr)_310px] xl:grid-cols-[minmax(0,1fr)_350px]">
          <h1 className={cn("text-[clamp(44px,min(6.4vw,11vh),100px)]", display, "leading-[0.95]")}><span className="block">One failure. </span><span className="block">Multiple alerts. </span><span className="block">Find where it began.</span></h1>
          <div className="self-end lg:pb-2">
            <p className="max-w-[440px] text-lg font-medium leading-relaxed">Find the origin of a cascading failure, with evidence you can verify.</p>
            <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-4">
              <Link to={me ? "/app" : "/register"} className={buttonClass({ variant: "secondary", size: "lg" }, "border-white px-7")}>Start investigation</Link>
              <Link to="/login" state={{ demo: true }} className="text-[15px] font-bold underline decoration-white/50 decoration-[1.5px] underline-offset-4 hover:decoration-white">Judge demo login</Link>
            </div>
          </div>
        </section>

        <StoreScene broken={broken} onBreak={choose} tall={narrow} className={narrow ? "mx-auto mt-10 w-full max-w-[440px] px-3" : "mx-auto mb-6 mt-8 w-full max-w-[1240px] px-6 lg:mb-4 lg:mt-3 lg:h-[clamp(390px,calc(100svh-400px),600px)]"} />
        <div className="relative z-10 mx-auto w-full max-w-[1360px] px-6 pb-6 lg:absolute lg:bottom-0 lg:left-1/2 lg:-translate-x-1/2">
          <div className="flex min-h-14 w-full flex-wrap items-center justify-between gap-x-5 gap-y-2 rounded-xl bg-surface px-5 py-3 text-fg sm:w-fit" aria-live="polite">
            <p className="text-[15px]">{broken ? <><b>{alerts} {alerts === 1 ? "alert" : "alerts"}, one cause.</b> Now break another.</> : <><b>All running.</b> Click a service to break it.</>}</p>
            <Button variant="secondary" size="sm" onClick={() => choose(null)} disabled={!broken}>Repair {broken && STOPS.find((s) => s.id === broken)!.name}</Button>
          </div>
        </div>
      </div>

      <div className="border-y border-border/70 bg-surface"><ul className="mx-auto flex max-w-[1280px] flex-wrap items-center gap-x-12 gap-y-3 px-6 py-5 text-[17px] font-bold">
        {["Ranks evidence", "Verifies citations", "Keeps humans in control"].map((t) => <li key={t} className="flex items-center gap-2.5"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-sage text-ok"><Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden /></span>{t}</li>)}
        <li className="text-sm font-medium text-muted lg:ml-auto">The model above is an illustration. The app uses only real telemetry.</li></ul></div>

      <section id="proof" className="mx-auto max-w-[1280px] scroll-mt-4 px-6 py-20 md:py-28">
        <div className="grid gap-x-16 gap-y-6 lg:grid-cols-2"><h2 className={cn("text-[38px] md:text-[56px]", display)}>Everyone raises the alarm. Only one service caused it.</h2>
          <div className="grid content-end gap-4 text-[17px] leading-relaxed text-ink-2"><p>When a service fails, every service that calls it starts failing too. TraceIQ follows the calls back, ranks the evidence, asks Gemini for the likely cause and checks each piece of evidence Gemini cites.</p>
            <p className="font-bold text-review">If the evidence is too weak, it says "inconclusive" instead of guessing.</p></div></div>
        <figure className="mt-12">
          <div className="rounded-2xl bg-powder p-3 sm:p-6 lg:p-10"><img src="/case.png" alt="A TraceIQ diagnosis naming the payment service, with numbered supporting evidence" className="block w-full rounded-xl shadow-lift" loading="lazy" /></div>
          <figcaption className="mt-4 text-[15px] text-muted">A real diagnosis from our test lab. Crossed-out numbers are citations from Gemini that TraceIQ checked and rejected.</figcaption>
        </figure>
      </section>

      <section id="how" className="scroll-mt-4 bg-lavender">
        <div className="mx-auto max-w-[1280px] px-6 py-20 md:py-24">
          <h2 className={cn("text-[38px] md:text-[56px]", display)}>From alert to answer</h2>
          <ol className="relative mt-12 grid gap-9 lg:grid-cols-6 lg:gap-0">
            <span className="absolute bottom-12 left-[21px] top-4 w-1 bg-brand lg:bottom-auto lg:left-4 lg:right-[16.6%] lg:top-[21px] lg:h-1 lg:w-auto" aria-hidden />
            {steps.map(([t, d], i) => (
              <li key={t} className="relative flex gap-5 lg:block lg:pr-6">
                <span className={cn("flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full border-4 text-[17px] font-extrabold", i === steps.length - 1 ? "border-primary bg-primary text-white" : "border-brand bg-surface")}>{i + 1}</span>
                <div className="lg:mt-5"><h3 className="text-xl font-extrabold tracking-tight">{t}</h3><p className="mt-1 text-[15px] leading-relaxed text-ink-2">{d}</p></div>
              </li>))}
          </ol>
        </div>
      </section>

      <section className="mx-auto max-w-[1280px] px-6 py-20 md:py-28">
        <div className="max-w-2xl"><h2 className={cn("text-[38px] md:text-[56px]", display)}>AI has limits</h2><p className="mt-4 text-[17px] leading-relaxed text-ink-2">TraceIQ enforces them in code. Gemini can suggest a cause, but it cannot act on one.</p></div>
        <ul className="mt-10 grid gap-5 lg:grid-cols-5">{limits.map((l) => (
          <li key={l.title} className={cn("flex flex-col justify-between gap-10 rounded-2xl p-6 md:p-8", l.tint, l.wide ? "lg:col-span-3" : "lg:col-span-2")}>
            <div aria-hidden>{l.art}</div>
            <div><h3 className="text-[25px] font-extrabold leading-tight tracking-[-0.03em]">{l.title}</h3><p className="mt-2 max-w-md text-[15px] leading-relaxed text-ink-2">{l.text}</p></div></li>))}</ul>
      </section>

      <footer className="border-t border-border/70 bg-surface">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-end justify-between gap-x-10 gap-y-8 px-6 py-14 md:py-16">
          <p className={cn("text-[34px] md:text-[52px]", display)}>Trace the Failure.<br />Discover the Cause.</p>
          <p className="max-w-sm text-sm leading-relaxed text-muted">Built with React, TypeScript, FastAPI, Google Gemini, SQLite, PostgreSQL, OpenTelemetry, Jaeger and Prometheus. It runs on one laptop with Docker Compose.</p>
        </div>
      </footer>
    </div>);
}
