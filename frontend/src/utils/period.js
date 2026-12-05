// Shared treatment-date period for the Dashboard and Facility alerts, so both pages show the same figures.
// Stored as the preset label (so "Last 12 months" stays relative to today) or as fixed dates for a custom range.
const KEY = "ghaf_dash_range";
export const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function presets() {
  const t = new Date();
  const first = (y, m) => new Date(y, m, 1);
  return [
    ["This month", first(t.getFullYear(), t.getMonth())],
    ["Last 3 months", first(t.getFullYear(), t.getMonth() - 2)],
    ["Last 12 months", first(t.getFullYear(), t.getMonth() - 11)],
    ["This year", first(t.getFullYear(), 0)],
  ].map(([label, from]) => ({ label, from: iso(from), to: iso(t) }));
}

export const DEFAULT_PRESET = "Last 12 months";

export function readRange() {
  const P = presets();
  const def = P.find((p) => p.label === DEFAULT_PRESET);
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "null");
    if (v?.label) return P.find((p) => p.label === v.label) || def;
    if (v?.from && v?.to && v.from <= v.to) return { from: v.from, to: v.to };
  } catch { /* private window */ }
  return def;
}

export function saveRange(r) {
  const p = presets().find((x) => x.from === r.from && x.to === r.to);
  try { localStorage.setItem(KEY, JSON.stringify(p ? { label: p.label } : { from: r.from, to: r.to })); } catch { /* ignore */ }
}
