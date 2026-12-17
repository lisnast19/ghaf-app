import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * Checkbox multi-select dropdown. Empty array = "All" (the default): every box shows ticked.
 *
 * props:
 *   options   [{value, label}] or [string]
 *   value     array of selected values ([] = all)
 *   onChange  (array) => void
 *   allLabel  text for the select-all row / button when everything is selected (default "All")
 *   className extra classes for the wrapper
 */
export function toParam(arr) {
  return arr && arr.length ? arr.join(",") : undefined;
}

export default function MultiSelect({ options = [], value = [], onChange, allLabel = "All", className = "", buttonClassName = "", disabled = false }) {
  const [open, setOpen] = useState(false);
  const [none, setNone] = useState(false); // "Select all" un-ticked: every box clear until one is picked
  const ref = useRef(null);
  const menuRef = useRef(null);
  const [pos, setPos] = useState(null);
  const opts = options.map((o) => (typeof o === "object" ? o : { value: o, label: String(o) }));
  const sel = (value || []).filter((v) => opts.some((o) => String(o.value) === String(v)));
  const all = sel.length === 0 && !none;
  const isOn = (v) => !none && (all || sel.some((x) => String(x) === String(v)));

  useEffect(() => {
    const h = (e) => {
      if (ref.current?.contains(e.target) || menuRef.current?.contains(e.target)) return;
      setOpen(false); setNone(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  // The menu is drawn on <body> with fixed position so panels with overflow:hidden cannot clip it.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = ref.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom;
      const up = below < 260 && r.top > below;
      setPos({ left: r.left, width: Math.max(r.width, 220), top: up ? undefined : r.bottom + 4,
               bottom: up ? window.innerHeight - r.top + 4 : undefined,
               maxH: Math.max(160, (up ? r.top : below) - 70) });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => { window.removeEventListener("scroll", place, true); window.removeEventListener("resize", place); };
  }, [open]);

  const toggle = (v) => {
    let next;
    if (none) { setNone(false); onChange([v]); return; }
    if (all) next = opts.map((o) => o.value).filter((x) => String(x) !== String(v));
    else if (sel.some((x) => String(x) === String(v))) next = sel.filter((x) => String(x) !== String(v));
    else next = [...sel, v];
    if (next.length === opts.length) next = [];
    if (next.length === 0) { setNone(true); onChange([]); return; }
    onChange(next);
  };

  const label = none
    ? "None selected"
    : all
    ? allLabel
    : sel.length === 1
    ? opts.find((o) => String(o.value) === String(sel[0]))?.label
    : `${sel.length} selected`;

  const Box = ({ on }) => (
    <span className={`w-4 h-4 rounded border flex items-center justify-center flex-shrink-0 ${on ? "bg-ghaf-600 border-ghaf-600" : "border-slate-300"}`}>
      {on && (
        <svg className="w-3 h-3 text-white" viewBox="0 0 12 12" fill="none">
          <path d="M2 6l3 3 5-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </span>
  );

  return (
    <div className={`relative ${className}`} ref={ref}>
      <button type="button" disabled={disabled} onClick={() => { if (open) setNone(false); setOpen((v) => !v); }}
        className={`${buttonClassName || "gh-input w-full"} flex items-center justify-between gap-2 text-left`}>
        <span className="truncate">{label}</span>
        <svg className={`h-4 w-4 opacity-60 flex-shrink-0 transition-transform ${open ? "rotate-180" : ""}`} viewBox="0 0 20 20" fill="currentColor">
          <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
        </svg>
      </button>
      {open && pos && createPortal(
        <div ref={menuRef} style={{ position: "fixed", left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width, zIndex: 1000 }}
          className="rounded-lg border border-hairline bg-white text-slate-700 shadow-[0_8px_24px_rgba(11,34,51,0.10)]">
          <button type="button" onClick={() => { if (all) { setNone(true); } else { setNone(false); onChange([]); } }}
            className="w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-slate-50 border-b border-slate-100 font-semibold text-left">
            <Box on={all} /> Select all
          </button>
          <div className="overflow-y-auto py-1" style={{ maxHeight: Math.min(256, pos.maxH) }}>
            {opts.map((o) => (
              <button key={String(o.value)} type="button" onClick={() => toggle(o.value)}
                className="w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-slate-50 text-left">
                <Box on={isOn(o.value)} /> <span>{o.label}</span>
              </button>
            ))}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
