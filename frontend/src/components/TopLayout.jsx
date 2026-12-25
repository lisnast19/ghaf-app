import { Suspense, useEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";
import BillingNotice from "./BillingNotice";
import TopNav from "./TopNav";
import { findNavItem } from "./Sidebar";
import { useAuth } from "../context/AuthContext";
import "../motion.css";

// Page frame with the menu along the top. (Layout.jsx is the earlier frame with the side menu.)
export default function TopLayout() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const current = findNavItem(pathname);

  // Browser tab shows the page name, so several open tabs can be told apart
  useEffect(() => {
    document.title = current ? `${current.item.label} · BIX Lite` : "BIX Lite";
  }, [current]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden">
      <TopNav />
      {["viewer", "facility_admin", "group_admin"].includes(user?.role) && <BillingNotice />}
      <main className="flex-1 overflow-y-auto bg-white">
        <div key={pathname} className="tn-page mx-auto max-w-[1720px] px-4 py-8 lg:px-8">
          <Suspense
            fallback={
              <div className="flex items-center gap-3 py-16 text-sm text-slate-600" role="status">
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-ghaf-200 border-t-ghaf-600" aria-hidden="true" />
                Loading…
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </div>
      </main>
    </div>
  );
}
