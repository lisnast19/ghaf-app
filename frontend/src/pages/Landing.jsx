import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import BixLogo from "../components/BixLogo";
import "./Landing.css";

const SITE = "https://ghafservices.com";
// The same contacts as ghafservices.com
const EMAIL = "contact@ghafservices.com";
const MAIL = `mailto:${EMAIL}?subject=${encodeURIComponent("Bix Lite enquiry")}`;
const CHAT = `https://wa.me/971522031447?text=${encodeURIComponent("Hello Ghaf, I would like to know more about Bix Lite.")}`;
const SIGN_IN = "/login";

// Sample month, AED 100,000 submitted. The parts add up to the whole.
const STAGES = [
  { key: "Paid", v: 78400, color: "#3d9cb2", text: "The insurer has paid. You see the amount by payer, doctor, department and month." },
  { key: "Denied", v: 6900, color: "#c9705d", text: "The insurer refused all or part of the claim. You see the denial code, what it means and which payer sent it." },
  { key: "Can still be resubmitted", v: 2300, color: "#e8b8ad", text: "Denied, but still inside the 21-day window, so it can be corrected and sent again." },
  { key: "Resubmitted", v: 3100, color: "#8a999f", text: "Sent back to the insurer with a correction or justification, and waiting for a new decision." },
  { key: "Waiting for a first reply", v: 9300, color: "#d5dcde", text: "Submitted, with no remittance yet. Claims waiting 45 days or more are marked overdue." },
];
const ANSWERS = [
  ["Why are we being denied?", "Denied amounts by reason and by payer, with the code explained in plain words."],
  ["Which payer is slow?", "How long each insurer takes to reply, and which claims are overdue."],
  ["Is something getting worse?", "Facility alerts flag a rise in denials so you can look into it early."],
  ["How are my clinics comparing?", "Every facility side by side: submitted, paid, denied and still waiting."],
  ["What do I give my manager?", "Monthly report packs and Excel files, ready to download."],
];
const STEPS = [
  ["Your clinic treats and bills", "You keep working in your own clinic system."],
  ["Ghaf reviews before submission", "Our team checks member details, approval codes, diagnosis coding and notes in your system, and sends you queries where something is missing."],
  ["The insurer replies", "Payments and denials appear in Bix Lite against the original claim."],
  ["Ghaf follows up the denials", "We prepare resubmissions from your records, and go to reconciliation when you ask us to."],
];
const pctOf = (v) => `${(v / 1000).toFixed(1)}%`;

function ClaimBar() {
  const [on, setOn] = useState(0);
  const s = STAGES[on];
  return (
    <figure className="rounded-xl border border-hairline bg-white p-5 sm:p-8" aria-label="Sample month: where AED 100,000 of claims is now">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-display text-lg font-bold text-ink">Where AED 100,000 of claims is now</span>
        <span className="text-sm text-slate-500">Sample figures</span>
      </figcaption>
      <div className="mt-5 flex h-14 gap-[3px] overflow-hidden rounded-md sm:h-16" aria-hidden="true">
        {STAGES.map((x, i) => (
          <div key={x.key} onClick={() => setOn(i)} className="ld-seg cursor-pointer" style={{ flexGrow: x.v, background: x.color, opacity: on === i ? 1 : 0.45, animationDelay: `${i * 90}ms` }} />
        ))}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {STAGES.map((x, i) => (
          <button key={x.key} type="button" aria-pressed={on === i} onClick={() => setOn(i)}
            className={`flex items-center gap-2 rounded-md border px-3 py-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-ghaf-600 ${on === i ? "border-ghaf-600 bg-ghaf-600/10 font-semibold text-ink" : "border-sage-line text-slate-600 hover:bg-sage"}`}>
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: x.color }} />{x.key}
          </button>
        ))}
      </div>
      <div key={s.key} className="ld-swap mt-6 grid gap-x-10 gap-y-2 sm:min-h-[72px] sm:grid-cols-[auto_1fr] sm:items-center" aria-live="polite">
        <p className="font-display text-4xl font-bold tabular-nums text-ink">AED {s.v.toLocaleString()}<span className="ml-3 text-base font-medium text-slate-500">{pctOf(s.v)}</span></p>
        <p className="max-w-[52ch] text-base text-slate-700">{s.text}</p>
      </div>
    </figure>
  );
}

const btn = "inline-flex items-center justify-center rounded-md px-5 py-3 text-[15px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ghaf-600";
const wrap = "mx-auto max-w-[1160px] px-5 sm:px-8";

function TalkToGhaf() {
  const [open, setOpen] = useState(false), box = useRef(null);
  useEffect(() => {
    if (!open) return;
    const away = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === "Escape") { setOpen(false); box.current?.querySelector("button").focus(); } };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  const item = "block rounded-md px-4 py-3 hover:bg-sage focus-visible:outline focus-visible:outline-2 focus-visible:outline-ghaf-600";
  return (
    <div ref={box} className="relative">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`${btn} border border-sage-line bg-white hover:bg-sage-mint`}>Talk to Ghaf</button>
      {open && (
        <div className="ld-swap absolute left-0 top-full z-10 mt-2 w-72 max-w-[calc(100vw-2.5rem)] rounded-lg border border-hairline bg-white p-1.5 shadow-lg">
          <a href={CHAT} target="_blank" rel="noreferrer" onClick={() => setOpen(false)} className={item}><span className="block font-semibold">Chat on WhatsApp</span><span className="block text-sm text-slate-600">Opens a chat with Ghaf</span></a>
          <a href={MAIL} onClick={() => setOpen(false)} className={item}><span className="block font-semibold">Send an email</span><span className="block text-sm text-slate-600">{EMAIL}</span></a>
        </div>
      )}
    </div>
  );
}

export default function Landing() {
  useEffect(() => {
    const before = document.title;
    document.title = "Bix Lite by Ghaf: see where every claim stands";
    return () => { document.title = before; };
  }, []);
  return (
    <div className="min-h-screen bg-white text-ink">
      <header className="bg-sage">
        <div className={`${wrap} flex h-[72px] items-center justify-between`}>
          <BixLogo />
          <Link to={SIGN_IN} className={`${btn} border border-sage-line bg-white py-2 hover:bg-sage-mint`}>Sign in</Link>
        </div>
      </header>

      <main>
        <section className="bg-sage pb-14 pt-12 sm:pb-20 sm:pt-20">
          <div className={wrap}>
            <h1 className="max-w-[17ch] text-balance font-display text-[40px] font-bold leading-[1.08] tracking-[-0.025em] sm:text-[60px]">See where every claim stands</h1>
            <p className="mt-6 max-w-[56ch] text-lg text-slate-700">Bix Lite follows your clinic's insurance claims from submission to payment: what was paid, what was denied and why, and what you are still waiting for.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to="/signup" className={`${btn} bg-ink-deep text-white hover:bg-ghaf-800`}>Sign up your clinic</Link>
              <TalkToGhaf />
            </div>
            <div className="mt-12 sm:mt-16"><ClaimBar /></div>
          </div>
        </section>

        <section className="py-16 sm:py-24">
          <div className={`${wrap} grid gap-10 lg:grid-cols-[1fr_1.7fr] lg:gap-16`}>
            <h2 className="max-w-[14ch] text-balance font-display text-3xl font-bold leading-tight tracking-[-0.02em] sm:text-4xl">Questions it answers for your clinic</h2>
            <dl className="divide-y divide-sage-line border-y border-sage-line">
              {ANSWERS.map(([q, a]) => (
                <div key={q} className="grid gap-1 py-5 sm:grid-cols-[1fr_1.3fr] sm:gap-8">
                  <dt className="font-display text-lg font-semibold">{q}</dt><dd className="text-base text-slate-700">{a}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className="bg-ink-deep py-16 text-white sm:py-24">
          <div className={wrap}>
            <h2 className="max-w-[22ch] text-balance font-display text-3xl font-bold leading-tight tracking-[-0.02em] sm:text-4xl">A claims team, with the figures in the open</h2>
            <p className="mt-4 max-w-[58ch] text-base text-ghaf-200">Ghaf's team works on your claims, and Bix Lite shows you the result at each step.</p>
            <ol className="mt-12 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
              {STEPS.map(([t, d], i) => (
                <li key={t} className="border-t-2 border-ghaf-300 pt-4">
                  <span className="font-display text-sm font-semibold text-ghaf-300">{i + 1}</span>
                  <h3 className="mt-1 font-display text-lg font-semibold">{t}</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-ghaf-100">{d}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="py-16 sm:py-24">
          <div className={`${wrap} grid gap-12 md:grid-cols-2 md:gap-16`}>
            <div>
              <h2 className="font-display text-2xl font-bold tracking-[-0.01em]">Each clinic sees only its own data</h2>
              <p className="mt-3 max-w-[52ch] text-base text-slate-700">Every login is tied to the facilities you choose. Clinic owners can have a view-only login that opens dashboards and reports but cannot change anything.</p>
            </div>
            <div>
              <h2 className="font-display text-2xl font-bold tracking-[-0.01em]">Coming soon: automatic checks</h2>
              <p className="mt-3 max-w-[52ch] text-base text-slate-700">Today our team reviews your claims by hand before they are submitted. We are working on automatic checks to support that review.</p>
            </div>
          </div>
        </section>

        <section className="bg-sage py-14 sm:py-16">
          <div className={`${wrap} flex flex-wrap items-center justify-between gap-6`}>
            <h2 className="max-w-[24ch] text-balance font-display text-2xl font-bold tracking-[-0.01em] sm:text-3xl">Want to see it with your own claims?</h2>
            <div className="flex flex-wrap gap-3">
              <Link to="/signup" className={`${btn} bg-ink-deep text-white hover:bg-ghaf-800`}>Sign up your clinic</Link>
              <a href={CHAT} target="_blank" rel="noreferrer" className={`${btn} border border-sage-line bg-white hover:bg-sage-mint`}>Chat on WhatsApp</a>
              <a href={MAIL} className={`${btn} border border-sage-line bg-white hover:bg-sage-mint`}>Email us</a>
            </div>
          </div>
        </section>
      </main>

      <footer className={`${wrap} flex flex-wrap items-center justify-between gap-3 py-8 text-sm text-slate-600`}>
        <span>Bix Lite, by Ghaf Business Services</span>
        <a href={SITE} className="underline underline-offset-4 hover:text-ghaf-600">ghafservices.com</a>
      </footer>
    </div>
  );
}
