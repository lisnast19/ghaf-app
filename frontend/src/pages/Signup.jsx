import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import apiClient from "../api/client";
import BixLogo from "../components/BixLogo";
import "../motion.css";

const STEPS = ["Your clinic", "Your login", "Documents", "Plan", "Portal access"];
const LAST = STEPS.length - 1;
const EMPTY = { clinic_name: "", licence_no: "", regulator: "DHA", billing_cycle: "monthly", contact_name: "", email: "", phone: "", password: "",
  dha_username: "", dha_password: "", riayati_username: "", riayati_password: "", consent: false, website: "" };

function Field({ label, hint, ...p }) {
  return (
    <label className="block">
      <span className="gh-label">{label}</span>
      <input className="gh-input mt-1 w-full" {...p} />
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

function FileField({ label, file, onPick }) {
  return (
    <label className={`flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-dashed p-4 focus-within:outline focus-within:outline-2 focus-within:outline-ghaf-600 ${file ? "border-ghaf-600 bg-ghaf-600/5" : "border-slate-400 hover:bg-sage"}`}>
      <span className="min-w-0"><span className="block font-semibold">{label}</span>
        <span className="block truncate text-sm text-slate-600">{file ? `${file.name} (${file.size < 1048576 ? `${Math.max(1, Math.round(file.size / 1024))} KB` : `${(file.size / 1048576).toFixed(1)} MB`})` : "No file chosen"}</span></span>
      <span className="gh-btn-secondary gh-btn-sm shrink-0 bg-white">{file ? "Change" : "Choose file"}</span>
      <input type="file" aria-label={label} accept=".pdf,.jpg,.jpeg,.png" className="sr-only" onChange={(e) => { onPick(e.target.files[0]); e.target.value = ""; }} />
    </label>
  );
}

export function errorText(err, fallback) {
  const d = err.response?.data?.detail;
  if (Array.isArray(d)) return d.map((x) => x.msg.replace(/^Value error, /, "")).join(". ");
  return typeof d === "string" ? d : fallback;
}

export default function Signup() {
  const [f, setF] = useState(EMPTY);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState({ trade_licence: null, facility_licence: null });
  const pick = (k) => (file) => {
    const bad = file && (!/\.(pdf|jpe?g|png)$/i.test(file.name) ? "Choose a PDF, JPG or PNG file." : file.size > 5 * 1024 * 1024 ? `${file.name} is larger than 5 MB.` : null);
    setErr(bad || null);
    if (file) setFiles((x) => ({ ...x, [k]: bad ? null : file }));
  };
  const [err, setErr] = useState(null);
  const [done, setDone] = useState(false);
  const heading = useRef(null), moved = useRef(false);
  const bind = (k) => ({ value: f[k], onChange: (e) => setF((x) => ({ ...x, [k]: e.target.value })) });

  useEffect(() => { document.title = "Sign up · Bix Lite"; }, []);
  useEffect(() => { if (moved.current) heading.current?.focus(); }, [step, done]);

  const submit = async (e) => {
    e.preventDefault();
    setErr(null); moved.current = true;
    if (step === 2 && !(files.trade_licence && files.facility_licence)) { setErr("Please add both licences to continue."); return; }
    if (step < LAST) { setStep(step + 1); return; }
    for (const [k, n] of [["dha", "Dubai (DHA eClaimLink)"], ["riayati", "Riayati"]])
      if (!f[`${k}_username`].trim() !== !f[`${k}_password`].trim()) { setErr(`Enter both the ${n} username and password, or leave both empty.`); return; }
    setBusy(true);
    try {
      const body = new FormData();
      body.append("details", JSON.stringify(f));
      Object.entries(files).forEach(([k, v]) => body.append(k, v));
      await apiClient.post("/signup", body, { timeout: 180000 });
      setF(EMPTY); setFiles({ trade_licence: null, facility_licence: null }); setDone(true);
    } catch (x) {
      setErr(errorText(x, "The sign-up could not be sent. Please try again."));
    } finally { setBusy(false); }
  };

  return (
    <div className="flex min-h-screen flex-col bg-sage text-ink">
      <header className="mx-auto flex w-full max-w-[1160px] items-center justify-between px-5 py-4 sm:px-8">
        <Link to="/" aria-label="Bix Lite home"><BixLogo /></Link>
        <p className="text-sm text-slate-600">Already have a login? <Link to="/login" className="font-semibold text-ghaf-600 underline underline-offset-4">Sign in</Link></p>
      </header>
      <main className="mx-auto w-full max-w-xl flex-1 px-4 pb-16 pt-6 sm:pt-12">
        {done ? (
          <div className="tn-page rounded-xl border border-hairline bg-white p-6 sm:p-8">
            <h1 ref={heading} tabIndex={-1} className="font-display text-2xl font-bold outline-none">Thank you, we have your details</h1>
            <p className="mt-3 text-slate-700">Ghaf will check them, set up your clinic and contact you. After that you can sign in with the email and password you chose.</p>
            <Link to="/" className="gh-btn mt-6 inline-block">Back to the home page</Link>
          </div>
        ) : (
          <form onSubmit={submit} className="rounded-xl border border-hairline bg-white p-6 sm:p-8">
            <ol className="flex gap-2" aria-label="Steps">
              {STEPS.map((s, i) => (
                <li key={s} aria-current={i === step ? "step" : undefined} className={`flex-1 border-t-4 pt-2 text-[11px] leading-tight sm:text-xs ${i <= step ? "border-ghaf-600 font-semibold text-ink" : "border-sage-line text-slate-500"}`}>{s}</li>
              ))}
            </ol>
            <div key={step} className="tn-page mt-6 space-y-4">
              <h1 ref={heading} tabIndex={-1} className="font-display text-2xl font-bold outline-none">{["Tell us about your clinic", "Choose your login", "Upload your licences", "Choose how you pay", "Connect your claims portal"][step]}</h1>
              {step === 0 && <>
                <Field label="Clinic name" required minLength={2} maxLength={200} autoComplete="organization" {...bind("clinic_name")} />
                <Field label="Facility licence number" required minLength={2} maxLength={50} {...bind("licence_no")} />
                <label className="block"><span className="gh-label">Licensed by</span>
                  <select className="gh-input mt-1 w-full" {...bind("regulator")}>
                    <option value="DHA">Dubai Health Authority (DHA)</option>
                    <option value="MOHAP">Ministry of Health (MOHAP), Riayati</option>
                  </select></label>
              </>}
              {step === 1 && <>
                <Field label="Your name" required minLength={2} maxLength={150} autoComplete="name" {...bind("contact_name")} />
                <Field label="Phone or WhatsApp" type="tel" required minLength={7} maxLength={30} pattern="[0-9+\(\) \-]+" title="Digits only, for example +971 50 000 0000" autoComplete="tel" {...bind("phone")} />
                <Field label="Email" type="email" required maxLength={255} autoComplete="username" hint="You will sign in with this." {...bind("email")} />
                <Field label="Password for Bix Lite" type="password" required minLength={10} maxLength={72} autoComplete="new-password" hint="At least 10 characters. Use a new one, not your portal password." {...bind("password")} />
              </>}
              {step === 2 && <>
                <p className="text-sm text-slate-700">Both are required. PDF, JPG or PNG, up to 5 MB each.</p>
                <FileField label="Trade licence" file={files.trade_licence} onPick={pick("trade_licence")} />
                <FileField label={f.regulator === "DHA" ? "DHA facility licence" : "MOHAP facility licence"} file={files.facility_licence} onPick={pick("facility_licence")} />
              </>}
              {step === 3 && <>
                <fieldset className="space-y-2">
                  <legend className="sr-only">Payment cycle</legend>
                  {[["monthly", "Monthly", "One payment every month."], ["quarterly", "Quarterly", "One payment every three months."], ["yearly", "Yearly", "One payment a year."]].map(([v, t, d]) => (
                    <label key={v} className={`flex cursor-pointer items-center gap-3 rounded-lg border p-4 ${f.billing_cycle === v ? "border-ghaf-600 bg-ghaf-600/5" : "border-sage-line hover:bg-sage"}`}>
                      <input type="radio" name="billing_cycle" value={v} checked={f.billing_cycle === v} onChange={() => setF((x) => ({ ...x, billing_cycle: v }))} className="h-4 w-4" />
                      <span><span className="block font-semibold">{t}</span><span className="block text-sm text-slate-600">{d}</span></span>
                    </label>
                  ))}
                </fieldset>
                <p className="text-sm text-slate-700">You pay nothing now. Ghaf will agree the price with you before your first payment.</p>
              </>}
              {step === 4 && <>
                <p className="text-sm text-slate-700">Ghaf uses this login to download your claims and payment files. If you don't have it with you, leave it empty and give it to us later.</p>
                {[["dha", "Dubai: DHA eClaimLink"], ["riayati", "Northern Emirates: Riayati"]].sort((a) => (a[0] === "dha") === (f.regulator === "DHA") ? -1 : 1).map(([k, t]) => (
                  <fieldset key={k} className="grid gap-3 border-t border-sage-line pt-3 sm:grid-cols-2">
                    <legend className="pr-3 text-sm font-semibold">{t}</legend>
                    <Field label="Username" maxLength={100} autoComplete="off" autoCapitalize="none" {...bind(`${k}_username`)} />
                    <Field label="Password" type="password" maxLength={100} autoComplete="new-password" {...bind(`${k}_password`)} />
                  </fieldset>
                ))}
                <label className="flex items-start gap-3 border-t border-sage-line pt-4 text-sm text-slate-700">
                  <input type="checkbox" required className="mt-1 h-4 w-4" checked={f.consent} onChange={(e) => setF((x) => ({ ...x, consent: e.target.checked }))} />
                  <span>I am authorised to share these details for this clinic, and I agree that Ghaf may use them to download and report on its claims.</span>
                </label>
                <p className="text-xs text-slate-500">Portal passwords and licences are stored encrypted. Only Ghaf's administrator can open them.</p>
              </>}
              <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[9999px]" {...bind("website")} />
            </div>
            {err && <p role="alert" className="mt-4 text-sm text-denied">{err}</p>}
            <div className="mt-6 flex justify-between gap-3">
              {step > 0 ? <button type="button" className="gh-btn-secondary" onClick={() => { moved.current = true; setErr(null); setStep(step - 1); }}>Back</button> : <span />}
              <button className="gh-btn" disabled={busy}>{step < LAST ? "Continue" : busy ? "Sending…" : "Send sign-up"}</button>
            </div>
          </form>
        )}
      </main>
    </div>
  );
}
