/**
 * DenialTrends.jsx — monthly denial trends per payer + scrubber rule coverage ("rule gaps").
 *
 * Complements Denial Intelligence (Calibration.jsx: all-time top codes, rule precision, recall queue).
 * API: GET /api/denial-trends/monthly, GET /api/denial-trends/rule-coverage
 */
import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import apiClient from "../api/client";
import DenialDrill from "./DenialDrill";
import { useAuth } from "../context/AuthContext";
import MultiSelect, { toParam } from "../components/MultiSelect";
import { presets, readRange, saveRange } from "../utils/period";

const TrendChart = lazy(() =>
  import("recharts").then(({ ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, ResponsiveContainer }) => ({
    default: ({ data }) => (
      <ResponsiveContainer width="100%" height={200}>
        <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <XAxis dataKey="month" tick={{ fontSize: 11 }} />
          <YAxis yAxisId="a" tick={{ fontSize: 11 }} width={56} />
          <YAxis yAxisId="r" orientation="right" tick={{ fontSize: 11 }} width={40} unit="%" />
          <Tooltip formatter={(v, n) => n === "denial_rate_pct" ? [`${v}%`, "Denial % of remitted"] : [`AED ${fmt(v)}`, "Denied amount"]} />
          <Bar yAxisId="a" dataKey="amount" fill="#0f766e" radius={[3, 3, 0, 0]} />
          <Line yAxisId="r" dataKey="denial_rate_pct" stroke="#b3412e" strokeWidth={2} dot={{ r: 3 }} connectNulls />
        </ComposedChart>
      </ResponsiveContainer>
    ),
  }))
);

const fmt = n => (n == null ? "—" : Number(n).toLocaleString("en-AE", { maximumFractionDigits: 0 }));
const monthLabel = m => {
  if (!m) return "";
  const [y, mo] = m.split("-");
  return new Date(Number(y), Number(mo) - 1, 1).toLocaleString("en-GB", { month: "short", year: "numeric" });
};

function Trend({ pct, diff }) {
  if (pct == null) return <span className="gh-chip gh-chip-neutral">new</span>;
  if (Math.abs(pct) < 5) return <span className="text-xs text-slate-500">→ {pct}%</span>;
  const up = pct > 0;   // more denials = bad
  return (
    <span className={`text-xs font-semibold ${up ? "text-red-600" : "text-emerald-600"}`}>
      {up ? "▲" : "▼"} {Math.abs(pct)}%{diff != null ? ` (${diff > 0 ? "+" : ""}${fmt(diff)})` : ""}
    </span>
  );
}

function WhyBtn({ onClick }) {
  return (
    <button onClick={onClick} title="See the TPA reasons, services, clinicians and diagnoses behind this code"
      className="ml-1 rounded-full border border-ghaf-600/40 px-2 py-0.5 text-[11px] font-semibold text-ghaf-600 hover:bg-ghaf-600 hover:text-white">
      Why?
    </button>
  );
}

function Coverage({ c }) {
  if (c === "exact") return <span className="gh-chip gh-chip-paid">rule</span>;
  if (c === "family") return <span className="gh-chip gh-chip-pending">family only</span>;
  return <span className="gh-chip gh-chip-denied">no rule</span>;
}

const STAGE_LABEL = { new: "New denials", redenied: "Re-denied after resubmission", all: "All denials" };

function Outcomes({ facilityId, payer }) {
  const [months, setMonths] = useState(3);
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    setD(null); setErr("");
    const params = { months };
    if (facilityId) params.facility_id = facilityId;
    if (payer) params.payer = payer;
    apiClient.get("/denial-trends/resub-outcomes", { params, timeout: 300000 })
      .then(r => setD(r.data)).catch(e => setErr(e?.response?.data?.detail || "Could not load outcomes"));
  }, [facilityId, payer, months]);
  const t = d?.totals;
  const answered = t ? t.paid_full + t.paid_part + t.redenied : 0;
  const n = v => (v == null ? "—" : Math.round(v).toLocaleString());
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-3xl text-sm text-slate-600">
          What happened to the lines the team <b>resubmitted</b>, by payer and original denial code. <b>Success</b> =
          paid in full or in part on the resubmission RA. <b>Re-denied</b> lines can only go to reconciliation with the
          insurer (Resubmission worklist → Reconciliation). Use a low success rate to change the approach or stop
          routine resubmission for that code.
        </p>
        <select className="gh-input py-1.5 text-sm" value={months} onChange={e => setMonths(Number(e.target.value))}>
          {[1, 3, 6, 12].map(m => <option key={m} value={m}>Resubmitted in last {m} month{m > 1 ? "s" : ""}</option>)}
        </select>
      </div>
      {err && <p className="text-sm text-denied">{err}</p>}
      {!d && !err && <p className="text-sm text-slate-500">Matching resubmissions with their remittances…</p>}
      {t && (
        <div className="grid gap-3 sm:grid-cols-4">
          <div className="gh-card p-4"><p className="gh-label">Lines resubmitted</p><p className="mt-1 text-2xl font-semibold">{n(t.lines)}</p><p className="text-xs text-slate-500">AED {n(t.denied_amount)} originally denied</p></div>
          <div className="gh-card p-4"><p className="gh-label">Awaiting resubmission RA</p><p className="mt-1 text-2xl font-semibold">{n(t.pending)}</p><p className="text-xs text-slate-500">insurer must answer within 30 days (SN 3.9.2)</p></div>
          <div className="gh-card border-l-4 border-l-paid p-4"><p className="gh-label">Paid after resubmission</p><p className="mt-1 text-2xl font-semibold">{answered ? Math.round(100 * (t.paid_full + t.paid_part) / answered) : 0}%</p><p className="text-xs text-slate-500">AED {n(t.recovered)} recovered</p></div>
          <div className="gh-card border-l-4 border-l-denied p-4"><p className="gh-label">Re-denied</p><p className="mt-1 text-2xl font-semibold">{answered ? Math.round(100 * t.redenied / answered) : 0}%</p><p className="text-xs text-slate-500">AED {n(t.redenied_amount)} → reconciliation</p></div>
        </div>
      )}
      {d && (
        <section className="gh-card overflow-x-auto p-4">
          <table className="min-w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="py-2 pr-3">Payer</th><th className="py-2 pr-3">Original code</th>
                <th className="py-2 pr-3 text-right">Lines</th><th className="py-2 pr-3 text-right">Awaiting RA</th>
                <th className="py-2 pr-3 text-right">Paid</th><th className="py-2 pr-3 text-right">Re-denied</th>
                <th className="py-2 pr-3 text-right">Success</th><th className="py-2 pr-3 text-right">Recovered AED</th>
                <th className="py-2 pr-3 text-right">Re-denied AED</th><th className="py-2">Top re-denial remark</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {d.rows.slice(0, 60).map(r => (
                <tr key={r.payer + r.denial_code}>
                  <td className="py-1.5 pr-3">{r.payer}<span className="block max-w-[180px] truncate text-xs text-slate-500">{r.payer_name}</span></td>
                  <td className="py-1.5 pr-3"><span className="font-mono">{r.denial_code}</span><span className="block max-w-[220px] truncate text-xs text-slate-500">{r.description}</span></td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{n(r.lines)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums text-slate-500">{n(r.pending)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{n(r.paid_full + r.paid_part)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{n(r.redenied)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">
                    {r.success_pct == null ? "—" : <span className={`gh-chip ${r.success_pct < 20 ? "gh-chip-denied" : r.success_pct < 50 ? "gh-chip-pending" : "gh-chip-paid"}`}>{Math.round(r.success_pct)}%</span>}
                  </td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{n(r.recovered)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{n(r.redenied_amount)}</td>
                  <td className="max-w-[260px] py-1.5 text-xs text-slate-600">{r.top_redenial_remark || "—"}</td>
                </tr>
              ))}
              {!d.rows.length && <tr><td colSpan={10} className="py-4 text-center text-slate-500">No resubmissions in this period.</td></tr>}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}

export default function DenialTrends() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [facilities, setFacilities] = useState([]);
  const [params] = useSearchParams();
  // a link (e.g. from Facility alerts) can name the facility: ?facility_id=7; otherwise the last one used
  const csv = v => (v ? String(v).split(",").map(x => x.trim()).filter(Boolean) : []);
  // a link (?facility_id=7 or 7,9) can preselect facilities; otherwise all facilities ([] = all, the default)
  const [facilityIds, setFacilityIds] = useState(() => (isAdmin ? csv(params.get("facility_id")) : []));
  const [payers, setPayers] = useState(() => csv(params.get("payer")));
  // what is sent: Admin = the ticked facilities that are in the (GHAF-001-free) list; others = their own facility
  const facilityId = isAdmin
    ? (toParam(facilities.length ? facilityIds.filter(id => facilities.some(f => String(f.id) === String(id))) : facilityIds) || "")
    : String(user?.facility_id || "");
  const payer = toParam(payers) || "";
  // same treatment-date period as the Dashboard and Facility alerts (shared, default Last 12 months)
  const [range, setRange] = useState(() => { const r = readRange(); return { from: r.from, to: r.to }; });
  useEffect(() => { if (range.from && range.to && range.from <= range.to) saveRange(range); }, [range]);
  const [month, setMonth] = useState(() => params.get("month") || "");   // "" = whole period
  const [exporting, setExporting] = useState(false);
  const [drill, setDrill] = useState(null);
  const stage = "all";
  const [view, setView] = useState("trends");
  const exportXlsx = async () => {
    const q = new URLSearchParams({ date_from: range.from, date_to: range.to });
    if (facilityId) q.set("facility_id", facilityId);
    if (payer) q.set("payer", payer);
    setExporting(true);
    try {
      const r = await apiClient.get(`/denial-trends/export.xlsx?${q}`, { responseType: "blob", timeout: 300000 });
      const name = ((r.headers["content-disposition"] || "").match(/filename="([^"]+)"/) || [])[1] || "denial_trends.xlsx";
      const url = URL.createObjectURL(r.data);
      const a = document.createElement("a");
      a.href = url; a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally { setExporting(false); }
  };
  const [monthly, setMonthly] = useState(null);
  const [coverage, setCoverage] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [gapsOnly, setGapsOnly] = useState(true);
  const [cats, setCats] = useState(null);

  useEffect(() => {
    if (!isAdmin) return;
    apiClient.get("/facilities")
      .then(r => setFacilities((r.data || []).filter(f => f.facility_code !== "GHAF-001")))
      .catch(() => {});
  }, [isAdmin]);

  useEffect(() => {
    const params = { date_from: range.from, date_to: range.to };
    if (facilityId) params.facility_id = facilityId;
    if (payer) params.payer = payer;
    setLoading(true); setError("");
    Promise.all([
      apiClient.get("/denial-trends/monthly", { params: { ...params, top: 20 } }),
      apiClient.get("/denial-trends/rule-coverage", { params }),
    ])
      .then(([m, c]) => {
        setMonthly(m.data); setCoverage(c.data);
        const ms = m.data.months || [];
        // default to the last complete month
        const complete = ms.filter(x => x !== m.data.partial_month);
        setMonth(prev => (prev === "" || ms.includes(prev) ? prev : ""));
      })
      .catch(e => setError(e?.response?.data?.detail || "Could not load denial trends"))
      .finally(() => setLoading(false));
  }, [facilityId, payer, range.from, range.to]);

  useEffect(() => {
    const params = { date_from: range.from, date_to: range.to };
    if (facilityId) params.facility_id = facilityId;
    if (payer) params.payer = payer;
    setCats(null);
    apiClient.get("/denial-trends/categories", { params, timeout: 300000 })
      .then(r => setCats(r.data)).catch(() => setCats(null));
  }, [facilityId, payer, range.from, range.to]);

  // payer list for the current facilities, kept while payers are ticked (the server answer only lists the ticked ones)
  const [payerList, setPayerList] = useState([]);
  useEffect(() => {
    if (!monthly?.payers) return;
    setPayerList(prev => {
      if (!payers.length) return monthly.payers;
      const seen = new Set(prev.map(p => p.payer));
      return [...prev, ...monthly.payers.filter(p => !seen.has(p.payer)), ...payers.filter(x => !seen.has(x) && !monthly.payers.some(p => p.payer === x)).map(x => ({ payer: x }))];
    });
  }, [monthly]);   // eslint-disable-line react-hooks/exhaustive-deps
  const payerOptions = payerList;
  const [attnFirst, setAttnFirst] = useState(true);
  const rows = useMemo(() => {
    // whole period: add each payer x code up over the months
    let rs = (monthly?.rows || []).filter(r => !month || r.month === month);
    if (!month) {
      const g = {};
      for (const r of rs) {
        const k = `${r.payer}|${r.denial_code}`;
        g[k] = g[k] ? { ...g[k], amount: g[k].amount + r.amount, lines: g[k].lines + r.lines, claims: g[k].claims + r.claims, attention: g[k].attention || r.attention }
                    : { ...r, change_amount: null, change_pct: null, vs_usual_pct: null };
      }
      rs = Object.values(g);
    }
    rs.sort((a, b) => (attnFirst ? (b.attention - a.attention) : 0) || (b.amount - a.amount));
    return rs.slice(0, 40);
  }, [monthly, month, attnFirst]);
  const attnCount = rows.filter(r => r.attention).length;
  const isPartial = false;
  const tot = month ? monthly?.totals?.find(t => t.month === month) : (monthly?.period && {
    denial_rate_pct: monthly.period.denial_rate_pct, rate_denied: monthly.period.denied, remitted: monthly.period.remitted,
    amount: monthly.totals.reduce((a, t) => a + t.amount, 0), lines: monthly.totals.reduce((a, t) => a + t.lines, 0) });
  const when = month ? monthLabel(month) : "whole period";
  const codes = useMemo(
    () => (coverage?.codes || []).filter(c => !gapsOnly || c.coverage === "none"),
    [coverage, gapsOnly]
  );
  const s = coverage?.summary;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="gh-eyebrow">Denial intelligence</p>
          <h1 className="gh-h1">Denial trends</h1>
          <p className="mt-1 text-sm text-slate-600">
            Top denial codes per payer by <b>treatment month</b>, for the same period as the Dashboard, so the
            denied amount and denial % match it. Also shows which codes the Claim Scrubber already catches.
          </p>
        </div>
        <button className="gh-btn-secondary text-sm" disabled={exporting} onClick={exportXlsx}>
          {exporting ? "Preparing…" : "Download Excel"}
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200">
        <div className="flex gap-1">
          {[["trends", "Denial trends"], ["outcomes", "Resubmission outcomes"]].map(([k, l]) => (
            <button key={k} onClick={() => setView(k)}
              className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${view === k ? "border-ghaf-600 text-ghaf-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}>{l}</button>
          ))}
        </div>
      </div>
      {view === "trends" && (
        <p className="-mt-3 text-xs text-slate-500">Denied = still denied after resubmissions (Final Rejection + Resub Rejected), the Dashboard's figure. Denial % = denied AED ÷ remitted AED. Recent treatment months are still being answered, so they look lower.</p>
      )}

      <section className="gh-section">
        <div className="flex flex-wrap items-end gap-3">
          {isAdmin && (
            <label className="min-w-[200px] flex-1">
              <span className="gh-label mb-1 block">Facility</span>
              <MultiSelect className="w-full" allLabel="All facilities" value={facilityIds}
                options={facilities.map(f => ({ value: String(f.id), label: f.facility_name }))}
                onChange={v => { setFacilityIds(v); setPayers([]); }} />
            </label>
          )}
          <label className="min-w-[200px] flex-1">
            <span className="gh-label mb-1 block">Payer / TPA</span>
            <MultiSelect className="w-full" allLabel="All payers" value={payers} onChange={setPayers}
              options={payerOptions.map(p => ({ value: p.payer, label: `${p.payer}${p.name ? ` — ${p.name}` : ""}` }))} />
          </label>
          <label className="w-44">
            <span className="gh-label mb-1 block">Treatment month</span>
            <select className="gh-input w-full" value={month} onChange={e => setMonth(e.target.value)}>
              <option value="">Whole period</option>
              {(monthly?.months || []).map(m => (
                <option key={m} value={m}>{monthLabel(m)}{m === monthly?.partial_month ? " (so far)" : ""}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <span className="gh-label">Period (treatment date, same as Dashboard)</span>
          {presets().map(p => (
            <button key={p.label} onClick={() => setRange({ from: p.from, to: p.to })}
              className={`gh-chip ${range.from === p.from && range.to === p.to ? "gh-chip-brand" : "gh-chip-neutral"}`}>{p.label}</button>
          ))}
          <input type="date" className="gh-input py-1 text-xs" value={range.from} onChange={e => setRange(r => ({ ...r, from: e.target.value }))} />
          <span>–</span>
          <input type="date" className="gh-input py-1 text-xs" value={range.to} onChange={e => setRange(r => ({ ...r, to: e.target.value }))} />
        </div>
        {loading && <p className="mt-3 text-sm text-slate-500">Loading… (first load of all facilities can take ~10 s)</p>}
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      </section>
      {view === "outcomes" ? <Outcomes facilityId={facilityId} payer={payer} /> : (<>

      {cats?.categories?.length > 0 && (
        <section className="gh-section">
          <p className="gh-eyebrow">By category · {cats.months[0] && monthLabel(cats.months[0])} – {cats.months.length && monthLabel(cats.months[cats.months.length - 1])}</p>
          <p className="mt-1 text-xs text-slate-500">Category from the payer's own reason for each activity (not the denial code alone). Shares and the monthly columns are denied AED.</p>
          <div className="mt-3 overflow-x-auto">
            <table className="gh-table w-full text-sm">
              <thead><tr>
                <th className="text-left">Category</th><th className="text-right">Lines</th><th className="text-right" title="Share of the denied amount">Share (AED)</th>
                <th className="text-right">Denied (AED)</th>
                {cats.months.map(m => <th key={m} className="text-right">{monthLabel(m)}</th>)}
                <th className="text-left">Main denial codes</th>
              </tr></thead>
              <tbody>
                {cats.categories.map(c => (
                  <tr key={c.category}>
                    <td className="font-medium">{c.category}</td>
                    <td className="text-right">{fmt(c.lines)}</td>
                    <td className="text-right">{c.share_pct}%</td>
                    <td className="text-right">{fmt(c.amount)}</td>
                    {c.by_month.map((n, i) => <td key={i} className="text-right text-slate-600">{fmt(n)}</td>)}
                    <td className="font-mono text-xs text-slate-600">{c.top_codes.map(([k, n]) => `${k} (AED ${fmt(n)})`).join(", ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {monthly && (
        <div className="grid gap-4 md:grid-cols-4">
          <div className="gh-card p-4">
            <p className="gh-eyebrow">Denial % of remitted · {when}</p>
            <p className="text-2xl font-semibold">{tot?.denial_rate_pct != null ? `${tot.denial_rate_pct}%` : "—"}</p>
            <p className="text-xs text-slate-500">{tot?.remitted ? `AED ${fmt(tot.rate_denied)} of AED ${fmt(tot.remitted)} remitted` : ""}</p>
          </div>
          <div className="gh-card p-4">
            <p className="gh-eyebrow">Denied AED by denial code · {when}</p>
            <p className="text-2xl font-semibold">AED {fmt(tot?.amount)}</p>
            <p className="text-xs text-slate-500">{fmt(tot?.lines)} lines (claims with a coded denied line)</p>
          </div>
          <div className="gh-card p-4">
            <p className="gh-eyebrow">Denied AED with a scrubber rule</p>
            <p className="text-2xl font-semibold">{s ? `${s.covered_lines_pct}%` : "—"}</p>
          </div>
          <div className="gh-card p-4">
            <p className="gh-eyebrow">Codes with no rule</p>
            <p className="text-2xl font-semibold">{s ? `${s.gap_codes} / ${s.codes}` : "—"}</p>
          </div>
        </div>
      )}

      {monthly?.totals?.length > 1 && (
        <section className="gh-card p-4">
          <p className="gh-eyebrow mb-2">Denied amount and denial % of remitted per treatment month</p>
          <Suspense fallback={<div className="h-[180px]" />}>
            <TrendChart data={monthly.totals} />
          </Suspense>
        </section>
      )}

      <section className="gh-card overflow-x-auto p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="gh-eyebrow">
            Top denial codes by payer · {when}{month ? " · compared with the previous treatment month" : ""}
          </p>
          <label className="flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" checked={attnFirst} onChange={e => setAttnFirst(e.target.checked)} />
            Above-usual first {attnCount > 0 && <span className="gh-chip gh-chip-denied">{attnCount} above usual</span>}
          </label>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase text-slate-500">
              <th className="py-2 pr-3">Payer</th><th className="pr-3">Code</th><th className="pr-3">Description</th>
              <th className="pr-3 text-right">Lines</th><th className="pr-3 text-right">Claims</th>
              <th className="pr-3 text-right">Denied AED</th><th className="pr-3" title="Change in denied AED">{isPartial ? "vs same days last month" : "vs prev month"}</th><th className="pr-3" title="Denied AED against the average of the 3 treatment months before">vs usual</th><th>Scrubber</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={`${r.payer}-${r.denial_code}`} className={`border-t border-slate-100 ${r.attention ? "bg-denied/5" : ""}`}>
                <td className="max-w-[170px] truncate py-1.5 pr-3" title={`${r.payer_name || ""} ${r.payer}`}>{r.payer}{r.payer_name && <span className="block truncate text-xs text-slate-400">{r.payer_name}</span>}</td>
                <td className="whitespace-nowrap pr-3"><span className="font-mono">{r.denial_code}</span> <WhyBtn onClick={() => setDrill({ code: r.denial_code, payer: r.payer, month })} /></td>
                <td className="min-w-[220px] max-w-[340px] py-1.5 pr-3 leading-snug text-slate-600">{r.description || "—"}</td>
                <td className="pr-3 text-right">{fmt(r.lines)}</td>
                <td className="pr-3 text-right">{fmt(r.claims)}</td>
                <td className="pr-3 text-right">{fmt(r.amount)}</td>
                <td className="whitespace-nowrap pr-3"><Trend pct={r.change_pct} diff={r.change_amount} /></td>
                <td className="whitespace-nowrap pr-3">{r.attention
                  ? <span className="gh-chip gh-chip-denied" title={`Usual ≈ AED ${fmt(r.usual_amount)}`}>▲ {r.vs_usual_pct == null ? "new" : `${r.vs_usual_pct > 0 ? "+" : ""}${r.vs_usual_pct}%`}</span>
                  : <span className="text-xs text-slate-500" title={r.usual_amount ? `Usual ≈ AED ${fmt(r.usual_amount)}` : ""}>{r.vs_usual_pct == null ? "—" : `${r.vs_usual_pct > 0 ? "+" : ""}${r.vs_usual_pct}%`}</span>}</td>
                <td>{r.has_rule ? <span className="gh-chip gh-chip-paid">rule</span> : <span className="gh-chip gh-chip-denied">gap</span>}</td>
              </tr>
            ))}
            {!rows.length && !loading && <tr><td colSpan={9} className="py-4 text-center text-slate-500">No denials in this month.</td></tr>}
          </tbody>
        </table>
      </section>

      <section className="gh-card overflow-x-auto p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="gh-eyebrow">
            Rule coverage · {range.from} to {range.to} · trend {coverage?.trend_months?.filter(Boolean).map(monthLabel).join(" → ")}
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={gapsOnly} onChange={e => setGapsOnly(e.target.checked)} /> Rule gaps only
          </label>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase text-slate-500">
              <th className="py-2 pr-3">Code</th><th className="pr-3">Description</th>
              <th className="pr-3 text-right">Lines</th><th className="pr-3 text-right" title="Share of the denied amount">Share (AED)</th>
              <th className="pr-3 text-right">Denied AED</th><th className="pr-3" title="Change in denied AED, last two complete months">Trend</th>
              <th className="pr-3">Top payers</th><th className="pr-3">Coverage</th><th>Rules / playbook</th>
            </tr>
          </thead>
          <tbody>
            {codes.map(c => (
              <tr key={c.denial_code} className="border-t border-slate-100 align-top">
                <td className="whitespace-nowrap py-1.5 pr-3"><span className="font-mono">{c.denial_code}</span> <WhyBtn onClick={() => setDrill({ code: c.denial_code, payer, month: "" })} /></td>
                <td className="min-w-[200px] max-w-[320px] py-1.5 pr-3 leading-snug text-slate-600">{c.description || "—"}</td>
                <td className="pr-3 text-right">{fmt(c.lines)}</td>
                <td className="pr-3 text-right">{c.share_pct}%</td>
                <td className="pr-3 text-right">{fmt(c.amount)}</td>
                <td className="pr-3"><Trend pct={c.change_pct} /></td>
                <td className="pr-3 text-xs">{c.top_payers.map(p => `${p.name || p.payer} (AED ${fmt(p.amount)})`).join(", ")}</td>
                <td className="pr-3"><Coverage c={c.coverage} /></td>
                <td className="text-xs">
                  {c.rules.map((r, i) => <div key={i}><b>{r.source}:</b> {r.rule}</div>)}
                  {c.playbook && <div className="text-slate-500">Playbook: {c.playbook.category} ({c.playbook.owner})</div>}
                  {!c.rules.length && !c.playbook && "—"}
                </td>
              </tr>
            ))}
            {!codes.length && !loading && <tr><td colSpan={9} className="py-4 text-center text-slate-500">Nothing to show.</td></tr>}
          </tbody>
        </table>
      </section>
      </>)}
      {drill && <DenialDrill code={drill.code} payer={drill.payer} facilityId={facilityId} month={drill.month} dateFrom={range.from} dateTo={range.to} onClose={() => setDrill(null)} />}
    </div>
  );
}
