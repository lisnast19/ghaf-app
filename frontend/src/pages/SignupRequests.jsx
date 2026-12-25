import { useCallback, useEffect, useState } from "react";
import apiClient from "../api/client";
import { errorText } from "./Signup";

const when = (d) => new Date(d).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
const CYCLE = { monthly: "Monthly", quarterly: "Quarterly", yearly: "Yearly" };
const TAG = { new: ["Waiting", "bg-ghaf-600/10 text-ghaf-600"], approved: ["Login opened", "bg-slate-100 text-slate-700"], rejected: ["Rejected", "bg-slate-100 text-slate-500"] };

async function download(r, kind) {
  const res = await apiClient.get(`/signup/requests/${r.id}/documents/${kind}`, { responseType: "blob" });
  const url = URL.createObjectURL(res.data), a = document.createElement("a");
  a.href = url; a.download = `${r.clinic_name} ${kind.replace("_", " ")}.${{ "application/pdf": "pdf", "image/jpeg": "jpg" }[res.data.type] || "png"}`;
  a.click(); setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function Row({ r, facilities, onDone }) {
  const [fac, setFac] = useState(r.known_facility_id ? String(r.known_facility_id) : "new"), [due, setDue] = useState(""), [cutoff, setCutoff] = useState(""), [secret, setSecret] = useState(null), [ask, setAsk] = useState(null), [busy, setBusy] = useState(false), [err, setErr] = useState(null);
  const run = async (fn) => { setBusy(true); setErr(null); try { await fn(); } catch (x) { setErr(errorText(x, "That did not work. Please try again.")); } finally { setBusy(false); } };
  const close = () => run(async () => {
    const res = await apiClient.post(`/signup/requests/${r.id}/${ask}`, ask === "approve" ? { facility_id: fac === "new" ? null : Number(fac), billing: due ? { cycle: r.billing_cycle, due_date: due, cutoff_date: cutoff } : null } : undefined);
    onDone(ask === "approve" ? `${res.data.created ? `${res.data.facility} was created. ` : ""}Login opened for ${res.data.email} (${res.data.facility}).` : `Request from ${r.clinic_name} rejected.`);
  });
  const portal = [["DHA eClaimLink", r.dha_username, r.has_dha, "dha_password"], ["Riayati", r.riayati_username, r.has_riayati, "riayati_password"]].filter((p) => p[1]);
  const facName = facilities.find((x) => x.id === (r.facility_id || Number(fac)))?.facility_name;
  return (
    <section aria-label={r.clinic_name} className="rounded-xl border border-hairline bg-white p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-lg font-bold text-ink">{r.clinic_name}</h2>
        <span className={`rounded px-2 py-1 text-xs font-semibold ${TAG[r.status][1]}`}>{TAG[r.status][0]}</span>
      </div>
      <dl className="mt-3 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {[["Licence", `${r.licence_no} (${r.regulator})`], ["Payment cycle", CYCLE[r.billing_cycle]], ["Contact", r.contact_name], ["Phone", r.phone], ["Email", r.email], ["Received", when(r.created_at)],
          ...(r.closed_at ? [["Closed", `${when(r.closed_at)} by ${r.closed_by}`]] : []), ...(r.facility_id ? [["Facility", facName || r.facility_id]] : []),
          ...portal.map(([n, u, has, k]) => [`${n} login`, `${u}${secret?.[k] ? ` / ${secret[k]}` : has ? " / password saved" : ""}`]),
          ...(!portal.length ? [["Portal login", "Not given yet"]] : []),
          ...(r.revealed_at ? [["Passwords last shown", `${when(r.revealed_at)} to ${r.revealed_by}`]] : [])].map(([k, v]) => (
          <div key={k}><dt className="text-slate-500">{k}</dt><dd className="break-words font-medium text-ink">{v}</dd></div>
        ))}
      </dl>
      {r.documents?.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-500">Licences</span>
          {r.documents.map((k) => <button key={k} className="gh-btn-secondary gh-btn-sm" disabled={busy} onClick={() => run(() => download(r, k))}>{k === "trade_licence" ? "Trade licence" : `${r.regulator} facility licence`}</button>)}
        </div>
      )}
      {r.status === "new" && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-sage-line pt-4">
          {ask ? <>
            <p className="mr-2 text-sm">{ask === "approve" ? `${fac === "new" ? `Create ${r.clinic_name}` : `Use ${facName}`} and open a view-only login for ${r.email}?` : "Reject this request? Its licences will be erased too."} {ask === "approve" && fac === "new" ? "The portal passwords move to Facility settings and are erased here." : "Any saved portal passwords here will be erased."}</p>
            <button className={ask === "approve" ? "gh-btn gh-btn-sm" : "gh-btn-danger gh-btn-sm"} disabled={busy} onClick={close}>{ask === "approve" ? "Yes, approve" : "Yes, reject"}</button>
            <button className="gh-btn-secondary gh-btn-sm" disabled={busy} onClick={() => setAsk(null)}>Cancel</button>
          </> : <>
            <select aria-label="Facility for this login" className="gh-input" value={fac} onChange={(e) => setFac(e.target.value)}>
              <option value="new">Create as a new clinic</option>
              {facilities.map((x) => <option key={x.id} value={x.id}>{x.facility_name}</option>)}
            </select>
            <label className="flex items-center gap-2 text-sm text-slate-600">First payment due <input type="date" className="gh-input" value={due} onChange={(e) => setDue(e.target.value)} /></label>
            {due && <label className="flex items-center gap-2 text-sm text-slate-600">Close access on <input type="date" className="gh-input" min={due} value={cutoff} onChange={(e) => setCutoff(e.target.value)} /></label>}
            <button className="gh-btn gh-btn-sm" disabled={!!due && !(cutoff > due)} onClick={() => setAsk("approve")}>Approve</button>
            {(r.has_dha || r.has_riayati) && (secret
              ? <button className="gh-btn-secondary gh-btn-sm" onClick={() => setSecret(null)}>Hide passwords</button>
              : <button className="gh-btn-secondary gh-btn-sm" disabled={busy} onClick={() => run(async () => setSecret((await apiClient.post(`/signup/requests/${r.id}/reveal`)).data))}>Show portal passwords</button>)}
            <button className="gh-btn-secondary gh-btn-sm" onClick={() => setAsk("reject")}>Reject</button>
          </>}
        </div>
      )}
      {err && <p role="alert" className="mt-3 text-sm text-denied">{err}</p>}
    </section>
  );
}

export default function SignupRequests() {
  const [rows, setRows] = useState(null), [facilities, setFacilities] = useState([]), [note, setNote] = useState(null), [err, setErr] = useState(null);
  const load = useCallback(() => apiClient.get("/signup/requests").then((r) => setRows(r.data)).catch((x) => setErr(errorText(x, "Could not load the sign-ups."))), []);
  useEffect(() => { load(); apiClient.get("/facilities").then((r) => setFacilities(r.data)).catch(() => {}); }, [load]);
  return (
    <div className="space-y-5">
      <div>
        <h1 className="gh-h1">Clinic sign-ups</h1>
        <p className="mt-1 max-w-[75ch] text-sm text-slate-600">Check both licences first. Approving creates the clinic, saves its portal login and opens the owner's view-only login. The first payment date is optional; you can also set it later on the Users page.</p>
      </div>
      {note && <p role="status" className="rounded-lg bg-sage px-4 py-3 text-sm">{note}</p>}
      {err && <p role="alert" className="text-sm text-denied">{err}</p>}
      {!rows && !err && <p className="text-sm text-slate-600">Loading…</p>}
      {rows?.length === 0 && <p className="rounded-xl border border-hairline p-6 text-sm text-slate-600">No sign-ups yet. They appear here when a clinic sends the form at /signup.</p>}
      {rows?.map((r) => <Row key={r.id} r={r} facilities={facilities} onDone={(m) => { setNote(m); load(); window.dispatchEvent(new Event("signups-changed")); }} />)}
    </div>
  );
}
