import { useEffect, useState } from "react";
import apiClient from "../api/client";

const day = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

// Payment reminder above every page, for clinic logins (their own facilities only)
export default function BillingNotice() {
  const [rows, setRows] = useState([]);
  useEffect(() => { apiClient.get("/billing/notice").then((r) => setRows(Array.isArray(r.data) ? r.data : [])).catch(() => {}); }, []);
  if (!rows.length) return null;
  return (
    <div role="status" className="border-b border-hairline bg-slate-50 px-4 py-2.5 text-sm text-ink lg:px-8">
      {rows.map((r) => (
        <p key={r.facility_id}>
          <b>{r.name}:</b>{" "}
          {r.status === "due_soon" && <>payment is due on <b>{day(r.due_date)}</b>.</>}
          {r.status === "overdue" && <span className="text-denied">payment was due on <b>{day(r.due_date)}</b>. Access closes on <b>{day(r.cutoff_date)}</b> if it is not paid.</span>}
          {r.status === "cut_off" && <span className="text-denied">access is paused because a payment is overdue. Please contact Ghaf.</span>}
        </p>
      ))}
    </div>
  );
}
