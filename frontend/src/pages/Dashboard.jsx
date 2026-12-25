import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import apiClient from "../api/client";
import DashboardTables, { TABLE_TABS } from "./DashboardTables";
import { useIsSuperAdmin } from "../hooks/useFacilityDefault";
import { useAuth } from "../context/AuthContext";
import { canOpen } from "../components/Sidebar";
import MultiSelect, { toParam } from "../components/MultiSelect";
import { readRange, saveRange } from "../utils/period";

// ─── Helpers ──────────────────────────────────────────────────────────────────
const AED = (v) => "AED " + Math.round(Number(v || 0)).toLocaleString("en-AE");
const compact = (v) => {
  const n = Number(v || 0);
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return Math.round(n).toLocaleString();
};
const pct = (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : "—");
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const monthLabel = (m) => new Date(`${m}-01`).toLocaleDateString("en-GB", { month: "short", year: "2-digit" });

// cycle colours: teals from the BIX logo cube; greys for money still waiting for an RA
const C = { paid: "#3d9cb2", part: "#8cd3df", denied: "#c9705d", window: "#e8b8ad", resub: "#8a999f", awaiting: "#d5dcde", alert: "#b3412e" };
const win = (x) => Math.max(0, (x.in_progress || 0) - (x.resub_await || 0));
const remittedAmt = (x) => x.net - x.awaiting;   // claims awaiting their first RA have no outcome yet
const SERIES = [
  { key: "Paid", color: C.paid, get: (x) => x.paid },
  { key: "Denied", color: C.denied, get: (x) => x.denied },
  { key: "Still in 21-day window", color: C.window, get: win },
  { key: "Resubmitted, awaiting RA", color: C.resub, get: (x) => x.resub_await || 0 },
  { key: "Awaiting first RA", color: C.awaiting, get: (x) => x.awaiting },
];
const FLAG = 0.1;   // denied above 10% of remitted, as on Facility alerts
const above = (f) => !f.stopped && remittedAmt(f) > 0 && f.denied / remittedAmt(f) > FLAG;
const CARD = "rounded-xl border border-hairline bg-white";

function presets() {
  const t = new Date();
  const first = (y, m) => new Date(y, m, 1);
  return [
    ["This month", first(t.getFullYear(), t.getMonth())],
    ["Last 3 months", first(t.getFullYear(), t.getMonth() - 2)],
    ["Last 12 months", first(t.getFullYear(), t.getMonth() - 11)],
    ["This year", first(t.getFullYear(), 0)],
  ].map(([label, from]) => ({ label, from: iso(from), to: iso(t) }));
}

// ─── Sections ─────────────────────────────────────────────────────────────────
const Dot = ({ color, round }) => <span className={`h-2 w-2 shrink-0 ${round ? "rounded-full" : "rounded-[3px]"}`} style={{ background: color }} />;

// Thin split bar: where a submitted amount is now
function SplitBar({ x, className }) {
  return (
    <div className={`flex gap-px overflow-hidden rounded-full bg-slate-100 ${className}`}>
      {SERIES.map((s) => (s.get(x) > 0 ? <div key={s.key} title={`${s.key}: ${AED(s.get(x))}`} style={{ flex: `${s.get(x) / x.net} 0 0`, background: s.color }} /> : null))}
    </div>
  );
}

function TotalCard({ t }) {
  const notes = [
    `${pct(t.paid, remittedAmt(t))} of remitted`, `${pct(t.denied, remittedAmt(t))} of remitted`, "Can still be resubmitted",
    `${(t.resub_await_n || 0).toLocaleString()} claims`, `${t.await_n.toLocaleString()} claims`,
  ];
  return (
    <section className={`${CARD} p-5`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className="font-display text-[32px] font-bold leading-tight tracking-[-0.035em] tabular-nums text-ink sm:text-[40px]" title={AED(t.net)}>
          <span className="mr-1.5 text-base font-semibold tracking-normal text-slate-600">AED</span>{compact(t.net)}
        </p>
        <p className="text-[13px] text-slate-600">submitted (net) across {t.n.toLocaleString()} claims</p>
      </div>
      <SplitBar x={t} className="my-4 h-4 !gap-0.5" />
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
        {SERIES.map((s, i) => (
          <div key={s.key} className="min-w-0">
            <p className="flex items-center gap-1.5 text-[13px] text-slate-600"><Dot color={s.color} />{s.key}</p>
            <p className="mt-0.5 font-display text-[21px] font-bold tracking-[-0.02em] tabular-nums text-ink" title={AED(s.get(t))}>{compact(s.get(t))}</p>
            <p className="text-[12.5px] tabular-nums text-slate-600">{notes[i]}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function StatusCard({ label, count, total, extra, color, alert }) {
  return (
    <div className={`rounded-[14px] border px-4 py-3.5 ${alert ? "border-denied/25 bg-denied/[0.05]" : "border-hairline bg-white"}`}>
      <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.07em] text-slate-600"><Dot color={color} round />{label}</p>
      <p className="mt-1.5 font-display text-[23px] font-bold leading-tight tabular-nums text-ink">{count.toLocaleString()}</p>
      <p className="text-[12.5px] tabular-nums text-slate-600">{pct(count, total)} of claims</p>
      {extra && <p className="text-[12.5px] tabular-nums text-slate-600">{extra}</p>}
    </div>
  );
}

function FollowUp({ items }) {
  return (
    <div className={`${CARD} grid grid-cols-1 divide-y divide-hairline overflow-hidden md:grid-cols-3 md:divide-x md:divide-y-0`}>
      {items.map((a) => {
        const body = (<>
          <p className="text-sm font-semibold text-ink">{a.label}</p>
          <p className={`font-display text-[22px] font-bold tracking-[-0.02em] tabular-nums ${a.red ? "text-denied" : "text-ink"}`}>{a.value}</p>
          <p className="text-[13px] text-slate-600">{a.note}</p>
        </>);
        return a.to ? <Link key={a.label} to={a.to} className="block px-4 py-3.5 hover:bg-slate-50">{body}</Link>
          : <div key={a.label} className="px-4 py-3.5">{body}</div>;
      })}
    </div>
  );
}

const COLS = [
  { label: "Facility", get: (f) => f.name }, { label: "Claims", get: (f) => f.n }, { label: "Submitted AED", get: (f) => f.net },
  { label: "Paid %", get: (f) => f.paid / (remittedAmt(f) || Infinity) }, { label: "Denied %", get: (f) => f.denied / (remittedAmt(f) || Infinity) },
  { label: "Overdue RA AED", get: (f) => f.overdue },
];

function FacilityTable({ rows, flag }) {
  const [sort, setSort] = useState({ i: 2, dir: -1 });
  const sorted = useMemo(() => {
    const g = COLS[sort.i].get;
    return [...rows].sort((a, b) => sort.dir * (g(a) > g(b) ? 1 : g(a) < g(b) ? -1 : 0));
  }, [rows, sort]);
  const num = (v) => Math.round(v).toLocaleString();
  return (
    <section className={`${CARD} overflow-hidden`}>
      <div className="px-5 pt-5">
        <h2 className="font-display text-base font-bold text-ink">Facilities</h2>
        <p className="text-[13px] text-slate-600">Denied % is of the remitted amount{flag ? "; above 10% is shown in red" : ""}. Click a heading to sort.</p>
      </div>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm tabular-nums">
          <thead>
            <tr className="border-b border-hairline text-[12.5px] text-slate-600">
              {COLS.map((c, i) => (
                <th key={c.label} className={`px-3 font-semibold ${i ? "text-right" : "pl-5 text-left"}`} aria-sort={sort.i === i ? (sort.dir < 0 ? "descending" : "ascending") : undefined}>
                  <button type="button" className={`whitespace-nowrap py-2.5 ${sort.i === i ? "text-ghaf-600" : "hover:text-ink"}`}
                          onClick={() => setSort((s) => ({ i, dir: s.i === i ? -s.dir : i ? -1 : 1 }))}>
                    {c.label}{sort.i === i ? (sort.dir < 0 ? " ↓" : " ↑") : ""}
                  </button>
                </th>
              ))}
              <th className="py-2.5 pl-3 pr-5 text-right font-semibold">Where it is</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((f) => (
              <tr key={f.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                <td className="whitespace-nowrap py-2 pl-5 pr-3 font-medium">{f.name}</td>
                <td className="px-3 text-right">{num(f.n)}</td>
                <td className="px-3 text-right">{num(f.net)}</td>
                <td className="px-3 text-right">{pct(f.paid, remittedAmt(f))}</td>
                <td className={`px-3 text-right ${flag && above(f) ? "font-bold text-denied" : ""}`}>{pct(f.denied, remittedAmt(f))}</td>
                <td className="px-3 text-right">{num(f.overdue)}</td>
                <td className="pl-3 pr-5"><SplitBar x={f} className="ml-auto h-2 w-[170px]" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ShareList({ title, hint, rows, total, state }) {
  return (
    <section className={`${CARD} p-5`}>
      <h2 className="font-display text-base font-bold text-ink">{title}</h2>
      <p className="text-[13px] text-slate-600">{hint}</p>
      {state && <p className="mt-4 text-sm text-slate-600">{state}</p>}
      {!state && !rows?.length && <p className="mt-4 text-sm text-slate-600">Nothing denied in this period.</p>}
      {!state && rows?.map((r) => (
        <div key={r.name} className="mt-3.5">
          <div className="flex justify-between gap-3 text-sm"><span className="min-w-0 font-semibold">{r.name}</span><span className="whitespace-nowrap tabular-nums">{AED(r.amount)}</span></div>
          {r.description && <p className="text-[12.5px] text-slate-600">{r.description}</p>}
          <div className="mt-1 flex items-center gap-2.5">
            <div className="h-[7px] flex-1 overflow-hidden rounded bg-slate-100"><div className="h-full" style={{ width: `${Math.min(100, (r.amount / total) * 100)}%`, background: C.denied }} /></div>
            <span className="w-10 text-right text-[12.5px] tabular-nums text-slate-600">{pct(r.amount, total)}</span>
          </div>
        </div>
      ))}
    </section>
  );
}

// One facility: why its claims are denied and by which payer (instead of the facility table)
function DeniedBreakdown({ facilityId, range }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let alive = true;
    setD(null); setErr(false);
    apiClient.get("/dashboard/denied-breakdown", { params: { facility_id: facilityId, date_from: range.from, date_to: range.to }, timeout: 120000 })
      .then((r) => alive && setD(r.data)).catch(() => alive && setErr(true));
    return () => { alive = false; };
  }, [facilityId, range]);
  const state = err ? "Couldn't load the denial breakdown." : d ? null : "Loading…";
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <ShareList title="Why claims are denied" hint="Denied amount by reason; adds up to the Denied figure above." rows={d?.reasons} total={d?.denied} state={state} />
      <ShareList title="Denied amount by payer" hint="Same total, split by payer." rows={d?.payers} total={d?.denied} state={state} />
    </div>
  );
}

// Monthly stacked bars (own SVG; the shared StackedBars component stays untouched)
function CycleChart({ months }) {
  const [hover, setHover] = useState(null);
  const W = 1120, H = 300, padL = 46, padB = 26, padT = 10;
  const totals = months.map((m) => SERIES.reduce((s, x) => s + Number(x.get(m) || 0), 0));
  const big = Math.max(...totals, 1), max = big * 1.04;
  const step = [1, 2, 2.5, 5, 10].map((k) => k * 10 ** Math.floor(Math.log10(big / 4))).find((k) => big / k <= 5);
  const ticks = []; for (let v = 0; v <= max; v += step) ticks.push(v);
  const tick = (v) => (v >= 1e6 ? `${+(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${+(v / 1e3).toFixed(1)}K` : `${v}`);
  const plotH = H - padB - padT, slot = (W - padL) / Math.max(months.length, 1);
  const bw = Math.min(56, slot * 0.6);
  const y = (v) => padT + plotH - (v / max) * plotH;
  const hd = hover != null ? months[hover] : null;
  return (
    <div className="overflow-x-auto">
      <div className="relative min-w-[640px]">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Monthly submitted amount by cycle status"
             onMouseLeave={() => setHover(null)}>
          {ticks.map((v, i) => (
            <g key={v}>
              <line x1={padL} x2={W} y1={y(v)} y2={y(v)} stroke="#0b2c3c" strokeOpacity={i ? 0.08 : 0.3} />
              <text x={padL - 8} y={y(v) + 4} textAnchor="end" fontSize="12" fill="#42606c">{tick(v)}</text>
            </g>
          ))}
          {months.map((m, i) => {
            const x = padL + slot * i + (slot - bw) / 2, top = y(totals[i]);
            let acc = 0;
            return (
              <g key={m.month} onMouseEnter={() => setHover(i)}>
                <rect x={padL + slot * i} y={padT} width={slot} height={plotH} fill={hover === i ? C.paid : "transparent"} fillOpacity="0.07" />
                <clipPath id={`dash-bar-${i}`}><rect x={x} y={top} width={bw} height={Math.max(0, y(0) - top) + 6} rx="6" /></clipPath>
                <g clipPath={`url(#dash-bar-${i})`}>
                  {SERIES.map((s) => { const v = Number(s.get(m) || 0), y0 = y(acc); acc += v; return v > 0 ? <rect key={s.key} x={x} y={y(acc)} width={bw} height={y0 - y(acc)} fill={s.color} /> : null; })}
                </g>
                <text x={x + bw / 2} y={H - 7} textAnchor="middle" fontSize="12" fill="#42606c">{monthLabel(m.month)}</text>
              </g>
            );
          })}
        </svg>
        {hd && (
          <div className="pointer-events-none absolute top-0 z-10 whitespace-nowrap rounded-lg bg-ink-deep px-3 py-2 text-xs text-white shadow-xl"
               style={hover < months.length / 2 ? { left: `${((padL + slot * (hover + 1)) / W) * 100}%` } : { right: `${100 - ((padL + slot * hover) / W) * 100}%` }}>
            <p className="font-semibold">{monthLabel(hd.month)}</p>
            <p className="mb-1 border-b border-white/20 pb-1 font-semibold tabular-nums">Submitted: {AED(hd.net)}</p>
            {SERIES.map((s) => (
              <p key={s.key} className="flex items-center gap-1.5 tabular-nums"><Dot color={s.color} />{s.key}: {AED(s.get(hd))} ({pct(s.get(hd), totals[hover])})</p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Main Dashboard ───────────────────────────────────────────────────────────
export default function Dashboard() {
  const P = useMemo(presets, []);
  const [facilities, setFacilities] = useState([]);
  // [] = all facilities. The Dashboard always opens on All facilities (no remembered selection).
  const [facilityIds, setFacilityIds] = useState([]);
  const isSuperAdmin = useIsSuperAdmin();
  const { user } = useAuth();
  const isViewer = user?.role === "viewer";
  // drop saved ids that are not in this page's list (e.g. the hidden demo clinic, or a facility no longer allowed)
  useEffect(() => {
    if (!facilities.length) return;
    const ok = facilityIds.filter((id) => facilities.some((f) => String(f.id) === String(id)));
    if (ok.length !== facilityIds.length) setFacilityIds(ok);
  }, [facilities, facilityIds]);
  const [range, setRange] = useState(() => { const r = readRange(); return { from: r.from, to: r.to }; });
  useEffect(() => { if (range.from && range.to && range.from <= range.to) saveRange(range); }, [range]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState("cycle");
  const [fetchIssues, setFetchIssues] = useState(0);

  useEffect(() => {
    if (!isSuperAdmin) return;
    apiClient.get("/dha-sync/fetch-health").then((r) => setFetchIssues(r.data.alerts || 0)).catch(() => {});
  }, [isSuperAdmin]);

  useEffect(() => {
    apiClient.get("/facilities")
      .then((r) => setFacilities(r.data.filter((f) => f.facility_code !== "GHAF-001" && f.is_active !== false)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!range.from || !range.to || range.from > range.to) return;
    setLoading(true); setError(null);
    const q = new URLSearchParams({ date_from: range.from, date_to: range.to });
    const fp = toParam(facilityIds);   // omitted = all (for non-admins: all of their own facilities)
    if (fp) q.set("facility_id", fp);
    apiClient.get(`/dashboard/cycle?${q}`, { timeout: 120000 })
      .then((r) => setData(r.data))
      .catch((err) => setError(err.response?.data?.detail || "Couldn't load the claim cycle."))
      .finally(() => setLoading(false));
  }, [facilityIds, range]);

  const t = data?.total;
  const months = data?.months || [];
  const rows = data?.facilities || [];
  // one facility in view (picked, or the only one this user has): show its denial breakdown instead of the table
  const shownIds = facilityIds.length ? facilityIds : facilities.length ? facilities.map((f) => String(f.id)) : (data?.facility_ids || []).map(String);
  const single = shownIds.length === 1 ? shownIds[0] : null;
  const subject = single ? facilities.find((f) => String(f.id) === single)?.facility_name
    : facilityIds.length ? `${facilityIds.length} facilities` : "All facilities";
  const remitted = t ? t.full_n + t.part_n + t.den_n : 0;
  const rate = t && remittedAmt(t) > 0 ? t.denied / remittedAmt(t) : 0;
  const nAbove = rows.filter(above).length;
  const link = (to) => (canOpen(to, user) ? to : null);
  const followUp = t ? [
    { label: "Overdue RAs", value: `AED ${compact(t.overdue)}`, note: `${t.overdue_n.toLocaleString()} claims, no RA 45+ days after submission`, red: t.overdue_n > 0 },
    { label: "Resubmission window open", value: `AED ${compact(win(t))}`, note: "Denied, still inside the 21 days", to: link("/resub-worklist") },
    single
      ? { label: "Denied rate", value: pct(t.denied, remittedAmt(t)), note: "Of the remitted amount, this period", red: !isViewer && !rows[0]?.stopped && rate > FLAG, to: link("/alerts") }
      : { label: "Denied above 10%", value: `${nAbove} ${nAbove === 1 ? "facility" : "facilities"}`, note: "Of the remitted amount, this period", red: !isViewer && nAbove > 0, to: link("/alerts") },
  ] : [];
  const field = "rounded-lg border border-sage-line bg-white px-2.5 py-1.5 text-[13px] text-ink outline-none focus:border-ghaf-600";

  return (
    <div className="min-w-0 space-y-6">
      {fetchIssues > 0 && (
        <Link to="/jobs" className="flex items-center justify-between gap-3 rounded-xl border border-denied/30 bg-denied/5 px-4 py-3 text-sm text-denied hover:bg-denied/10">
          <span><b>{fetchIssues} fetch {fetchIssues === 1 ? "issue" : "issues"}:</b> a facility's data may be out of date, so its figures here may be incomplete.</span>
          <span className="whitespace-nowrap font-medium">See Fetch health →</span>
        </Link>
      )}
      {/* ── Title and filters ── */}
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
        <div>
          <h1 className="font-display text-[26px] font-bold leading-tight tracking-[-0.02em] text-ink">Claim cycle</h1>
          <p className="text-[13px] text-slate-600">{subject}, by encounter date.{data?.as_of ? ` Figures as of ${data.as_of}` : ""}</p>
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          <div className="flex max-w-full overflow-x-auto rounded-lg bg-sage p-[3px]">
            {P.map((p) => {
              const on = p.from === range.from && p.to === range.to;
              return (
                <button key={p.label} type="button" aria-pressed={on} onClick={() => setRange({ from: p.from, to: p.to })}
                        className={`whitespace-nowrap rounded-md px-2.5 py-1 text-[13px] ${on ? "bg-white font-semibold text-ghaf-600" : "text-ink hover:bg-white/60"}`}>
                  {p.label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-1.5 text-[13px] text-slate-600">
            <input type="date" className={field} value={range.from} max={range.to} aria-label="Encounter from"
                   onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} />
            <span>to</span>
            <input type="date" className={field} value={range.to} min={range.from} aria-label="Encounter to"
                   onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} />
          </div>
          {facilities.length > 1 && (
            <MultiSelect className="w-full min-w-0 sm:w-auto sm:min-w-[200px]" buttonClassName={`${field} w-full`} allLabel="All facilities"
                         options={facilities.map((f) => ({ value: String(f.id), label: f.facility_name }))}
                         value={facilityIds} onChange={setFacilityIds} />
          )}
        </div>
      </div>

      {/* ── Tabs ── */}
      <div className="flex gap-5 overflow-x-auto border-b border-hairline">
        {[{ key: "cycle", label: "Claim cycle" }, ...TABLE_TABS].map((x) => (
          <button key={x.key} type="button" onClick={() => setTab(x.key)}
                  className={`-mb-px shrink-0 whitespace-nowrap border-b-2 py-2 text-sm ${tab === x.key
                    ? "border-ghaf-600 font-semibold text-ghaf-600" : "border-transparent font-medium text-slate-600 hover:text-ink"}`}>
            {x.label}
          </button>
        ))}
      </div>

      {tab !== "cycle" ? <DashboardTables tab={tab} facilityId={toParam(facilityIds) || ""} range={range} /> : (<>
      {error && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-denied/25 bg-denied/[0.06] p-4 text-sm text-denied">
          {error}
          <button className="gh-btn-secondary gh-btn-sm" onClick={() => setRange((r) => ({ ...r }))}>Retry</button>
        </div>
      )}

      {loading && !t && <div className="rounded-2xl bg-white p-10 text-center text-sm text-slate-500">Loading the claim cycle…</div>}

      {t && (
        <div className={`space-y-6 transition-opacity ${loading ? "opacity-50" : ""}`}>
          {t.n === 0 ? (
            <div className="rounded-2xl bg-white p-10 text-center text-sm text-slate-500">
              No claims with an encounter date in this period. Try a wider date range or another facility.
            </div>
          ) : (
            <>
              <TotalCard t={t} />

              <div>
                <h2 className="mb-3 font-display text-base font-bold text-ink">
                  Claim status <span className="font-normal text-slate-600">· {t.n.toLocaleString()} claims</span>
                </h2>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                  <StatusCard label="Fully paid" count={t.full_n} total={t.n} color={C.paid} />
                  <StatusCard label="Partially paid" count={t.part_n} total={t.n} color={C.part} />
                  <StatusCard label="Fully denied" count={t.den_n} total={t.n} color={C.denied} />
                  <StatusCard label="Awaiting first RA" count={t.await_n} total={t.n} color="#b9c4c8" extra={AED(t.awaiting)} />
                  <StatusCard label="Overdue RA" count={t.overdue_n} total={t.n} color={C.alert} extra={AED(t.overdue)} alert={!!t.overdue_n} />
                  <StatusCard label="Resubmitted" count={t.resub} total={t.n} color={C.resub} extra={`${remitted.toLocaleString()} remitted`} />
                </div>
              </div>

              <div>
                <h2 className="mb-3 font-display text-base font-bold text-ink">{isViewer ? "To follow up" : "Needs action"}</h2>
                <FollowUp items={followUp} />
              </div>

              {single ? <DeniedBreakdown facilityId={single} range={range} /> : <FacilityTable rows={rows} flag={!isViewer} />}

              <section className={`${CARD} p-5`}>
                <h2 className="font-display text-base font-bold text-ink">Monthly submitted amount by cycle status</h2>
                <p className="text-[13px] text-slate-600">Each bar is one encounter month; the light grey part has no RA yet.</p>
                <div className="mb-3 mt-2.5 flex flex-wrap gap-x-3.5 gap-y-1 text-[12.5px] text-slate-600">
                  {SERIES.map((s) => <span key={s.key} className="inline-flex items-center gap-1.5"><Dot color={s.color} />{s.key}</span>)}
                </div>
                <CycleChart months={months} />
              </section>
            </>
          )}
        </div>
      )}
      </>)}
    </div>
  );
}
