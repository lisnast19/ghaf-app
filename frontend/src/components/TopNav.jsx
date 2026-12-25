import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import apiClient from "../api/client";
import BixLogo from "./BixLogo";
import { useAuth } from "../context/AuthContext";
import { Icon, ICONS, NAV_SECTIONS, canOpen, findNavItem, itemAllowed } from "./Sidebar";

const total = (section, counts) => section.items.reduce((n, i) => n + (counts[i.badge] || 0), 0);
const Badge = ({ n }) => (n > 0 ? <span className="ml-auto rounded-full bg-denied px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white">{n}</span> : null);

function Items({ section, counts, onPick }) {
  return section.items.map((it) => (
    <NavLink key={it.to} to={it.to} end={it.end} onClick={onPick}
      className={({ isActive }) => `flex items-center gap-2.5 rounded-md px-3 py-2 text-[13.5px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-ghaf-600 ${isActive ? "bg-ghaf-600/10 font-semibold text-ghaf-600" : "text-ink hover:bg-ghaf-600/5"}`}>
      <Icon d={ICONS[it.icon]} /><span>{it.label}</span><Badge n={counts[it.badge]} />
    </NavLink>
  ));
}

export default function TopNav() {
  const { user, logout } = useAuth();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(null);       // label of the open menu
  const [mobile, setMobile] = useState(false);
  const [counts, setCounts] = useState({});   // red numbers on the menu, by badge name
  const bar = useRef(null);
  const sections = NAV_SECTIONS.map((s) => ({ ...s, items: s.items.filter((i) => itemAllowed(i, user)) })).filter((s) => s.items.length);
  const current = findNavItem(pathname)?.section.label;

  useEffect(() => {
    let alive = true;
    const get = (badge, url) => apiClient.get(url).then((r) => alive && setCounts((c) => ({ ...c, [badge]: r.data.count || 0 }))).catch(() => {});
    const load = () => {
      if (canOpen("/alerts", user)) get("alerts", "/alerts");
      if (canOpen("/sign-ups", user)) get("signups", "/signup/requests/waiting");
    };
    load();
    const t = setInterval(load, 30 * 60 * 1000);
    window.addEventListener("signups-changed", load);
    return () => { alive = false; clearInterval(t); window.removeEventListener("signups-changed", load); };
  }, [user?.role, user?.pages?.length]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setOpen(null); setMobile(false); }, [pathname]);
  useEffect(() => {
    const away = (e) => { if (!bar.current?.contains(e.target)) { setOpen(null); setMobile(false); } };
    const esc = (e) => { if (e.key === "Escape") { setOpen(null); setMobile(false); } };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, []);
  return (
    <header ref={bar} className="relative z-40 border-b border-hairline bg-sage">
      <div className="mx-auto flex h-16 max-w-[1720px] items-center gap-6 px-4 lg:px-8">
        <Link to="/" aria-label="Bix Lite, Dashboard" className="shrink-0"><BixLogo /></Link>
        <nav aria-label="Main" className="hidden h-full items-stretch gap-1 xl:flex">
          {sections.map((s) => {
            const on = s.label === current, isOpen = open === s.label;
            if (s.items.length === 1) return (   // nothing to choose from: go straight to the page
              <NavLink key={s.label} to={s.items[0].to} end={s.items[0].end} onClick={() => setOpen(null)}
                className={({ isActive }) => `flex items-center gap-1.5 whitespace-nowrap border-b-2 border-t-2 border-t-transparent px-3 text-[13.5px] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ghaf-600 ${isActive ? "border-b-ghaf-600 font-semibold text-ghaf-600" : "border-b-transparent text-ink hover:text-ghaf-600"}`}>
                {s.items[0].label}<Badge n={total(s, counts)} />
              </NavLink>
            );
            return (
              <div key={s.label} className="relative flex">
                <button type="button" aria-expanded={isOpen} aria-haspopup="true" onClick={() => setOpen(isOpen ? null : s.label)}
                  className={`flex items-center gap-1.5 whitespace-nowrap border-b-2 border-t-2 border-t-transparent px-3 text-[13.5px] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ghaf-600 ${on ? "border-b-ghaf-600 font-semibold text-ghaf-600" : "border-b-transparent text-ink hover:text-ghaf-600"}`}>
                  {s.label}
                  <Badge n={total(s, counts)} />
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className={`transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`}><path d="M6 9l6 6 6-6" /></svg>
                </button>
                <div className={`tn-menu glass absolute left-0 top-full w-64 rounded-b-lg border border-t-0 border-hairline p-1.5 shadow-lg ${isOpen ? "tn-open" : ""}`}>
                  <Items section={s} counts={counts} onPick={() => setOpen(null)} />
                </div>
              </div>
            );
          })}
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-4">
          <div className="hidden text-right sm:block">
            <p className="text-sm font-semibold text-slate-800">{user?.full_name}</p>
            <p className="text-xs capitalize text-slate-500">{user?.role?.replace("_", " ")}</p>
          </div>
          <button onClick={logout} className="gh-btn-secondary whitespace-nowrap py-1.5">Sign out</button>
          <button type="button" aria-label="Menu" aria-expanded={mobile} onClick={() => setMobile((m) => !m)} className="gh-btn-secondary px-2 py-1.5 xl:hidden">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
          </button>
        </div>
      </div>
      <nav aria-label="Main" className={`tn-menu glass absolute inset-x-0 top-full max-h-[calc(100vh-6rem)] overflow-y-auto border-b border-hairline p-4 shadow-lg xl:hidden ${mobile ? "tn-open" : ""}`}>
          {sections.map((s) => (
            <div key={s.label} className="mb-3">
              <p className="mb-1 px-3 text-xs font-semibold text-slate-600">{s.label}</p>
              <Items section={s} counts={counts} onPick={() => setMobile(false)} />
            </div>
          ))}
      </nav>
    </header>
  );
}
