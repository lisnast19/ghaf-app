"""
dashboard.py — Claim cycle status for the Dashboard.

  GET /api/dashboard/cycle?facility_id=1,2&date_from=&date_to=   claims (facility_id: one id or a comma list; omit = all) by encounter date, where each one is in the cycle

One row per claim (latest submission; amount = the ORIGINAL submission's net, Claim Cycle V2). Paid = all RAs for the claim, capped at the
claim net. Denied = Final Rejection (no resubmission, 21-day window closed) + Resub Rejected (resubmission denied
again); In progress = resubmission/reconciliation awaiting its RA or a denial inside the 21-day window; Awaiting RA =
net of claims with no RA yet — the half-yearly report's definitions. Per-claim ingredients come from the precomputed claim_cycle table (rebuilt when claims/remittances change); results
are cached for an hour per (facility, dates).
"""
from __future__ import annotations

import threading
import time
from datetime import date, timedelta
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import User
from ..security import resolve_facility, check_facility, allowed_facility_ids, is_clinic_user, get_current_user

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])
TTL = 3600
_cache: dict = {}

_SQL = """
WITH o AS (   -- the shared claim-cycle calculation (services/claim_cycle.py); month = ORIGINAL treatment date
  SELECT * FROM claim_outcome(current_date)
  WHERE enc0 >= :d0 AND enc0 < :d1 AND (CAST(:fs AS int[]) IS NULL OR facility_id = ANY(CAST(:fs AS int[])))
    AND facility_id NOT IN (SELECT id FROM facilities WHERE facility_code = 'GHAF-001')),
x AS (
  SELECT to_char(o.enc0, 'YYYY-MM') m, o.net, o.remitted, least(greatest(o.paid, 0), o.net) paid, o.denied, o.in_progress,
         -- in progress split: resubmission / reconciliation sent and awaiting its RA vs denied inside the 21-day window
         CASE WHEN o.has_recons OR o.resub_net > 0 THEN o.in_progress - o.window_open ELSE 0 END resub_await,
         coalesce(cl.resubmission_count, 0) > 0 OR cl.resubmission_type IS NOT NULL resub,
         CASE WHEN NOT o.remitted THEN current_date - cl.submission_date::date END age,
         -- SN 03/2019 3.9.4: emergency (encounter type with Emergency Room) RA due in 7 days, else 45 (3.9.1)
         CASE WHEN coalesce((cl.encounter_type IN ('2', '4', '6') OR (cl.encounter_type ILIKE '%emergency%' AND cl.encounter_type NOT ILIKE '%no emergency%')), false) THEN 7 ELSE 45 END sn_days
  FROM o JOIN claims cl ON cl.id = o.lid)
SELECT m, count(*) n, sum(net) net, count(*) FILTER (WHERE resub) resub,
       count(*) FILTER (WHERE remitted AND paid >= net - 0.5) full_n,
       count(*) FILTER (WHERE remitted AND paid > 0.5 AND paid < net - 0.5) part_n,
       count(*) FILTER (WHERE remitted AND paid <= 0.5 AND net > 0.5) den_n,
       count(*) FILTER (WHERE NOT remitted) await_n,
       count(*) FILTER (WHERE NOT remitted AND age > sn_days) overdue_n,
       sum(paid) paid, sum(denied) FILTER (WHERE remitted) denied, sum(in_progress) in_progress,
       sum(net) FILTER (WHERE NOT remitted) awaiting, sum(resub_await) resub_await, count(*) FILTER (WHERE resub_await > 0.005) resub_await_n, sum(net) FILTER (WHERE NOT remitted AND age > sn_days) overdue
FROM x GROUP BY 1 ORDER BY 1
"""
# Same calculation, one row per facility and month: the Dashboard's months, totals and facility table all come from it.
_SQL_FAC = (_SQL.replace("SELECT to_char(o.enc0, 'YYYY-MM') m,", "SELECT o.facility_id fid, to_char(o.enc0, 'YYYY-MM') m,")
            .replace("SELECT m, count(*) n,", "SELECT fid, m, count(*) n,")
            .replace("FROM x GROUP BY 1 ORDER BY 1", "FROM x GROUP BY 1, 2 ORDER BY 2, 1"))

COUNTS = ("n", "resub", "full_n", "part_n", "den_n", "await_n", "overdue_n", "resub_await_n")
AMOUNTS = ("net", "paid", "denied", "in_progress", "awaiting", "overdue", "resub_await")


@router.get("/cycle")
def claim_cycle(facility_id: Optional[str] = None, date_from: Optional[date] = None, date_to: Optional[date] = None,
                db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    facility_id = _resolve_ids(db, user, facility_id)
    d1 = date_to or date.today()
    d0 = date_from or (d1.replace(day=1) - timedelta(days=335)).replace(day=1)
    if d0 > d1:
        raise HTTPException(400, "date_from is after date_to")
    key = (facility_id, d0, d1)
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < TTL:
        return hit[1]
    if hit:   # stale: answer now, recompute in the background (All facilities takes ~9 s)
        if key not in _busy:
            threading.Thread(target=_refresh, args=(facility_id, d0, d1), daemon=True).start()
        return hit[1]
    return _build(db, facility_id, d0, d1)


_busy: set = set()


def parse_ids(v) -> list[int]:
    """"1,2,3" (or a single id) -> [1, 2, 3]; empty -> []."""
    if v is None:
        return []
    try:
        return sorted({int(x) for x in str(v).split(",") if x.strip()})
    except ValueError:
        raise HTTPException(400, "facility_id must be an id or a comma-separated list of ids")


def _resolve_ids(db, user, raw):
    """Facility ids to query as a sorted tuple, or None for all (Super Admin). Others: every id must be theirs;
    none given = all of theirs."""
    ids = parse_ids(raw)
    allowed = allowed_facility_ids(db, user)
    if allowed is None:
        return tuple(ids) or None
    if not ids:
        if not allowed:
            raise HTTPException(400, "Choose a facility")
        return tuple(sorted(int(a) for a in allowed))
    for i in ids:
        check_facility(db, user, i)
    return tuple(ids)


def _refresh(facility_id, d0, d1):
    from ..database import SessionLocal
    key = (facility_id, d0, d1)
    if key in _busy:
        return
    _busy.add(key)
    db = SessionLocal()
    try:
        _build(db, facility_id, d0, d1)
    except Exception:
        pass
    finally:
        db.close()
        _busy.discard(key)


def warm():
    """Pre-compute the default All-facilities view at startup so the first Dashboard open is instant."""
    d1 = date.today()
    y, m = divmod(d1.year * 12 + d1.month - 1 - 11, 12)   # same as the page's "Last 12 months" preset
    d0 = date(y, m + 1, 1)
    threading.Thread(target=_refresh, args=(None, d0, d1), daemon=True).start()


def _build(db, facility_id, d0, d1):
    key = (facility_id, d0, d1)
    from ..services import claim_cycle
    claim_cycle.ensure(db)
    rows = db.execute(text(_SQL_FAC), {"fs": list(facility_id) if facility_id else None, "d0": d0, "d1": d1 + timedelta(days=1)}).mappings().all()
    by_month, by_fac = {}, {}
    for r in rows:
        for box, k0 in ((by_month, r["m"]), (by_fac, r["fid"])):
            c = box.setdefault(k0, dict.fromkeys(COUNTS + AMOUNTS, 0))
            for k in COUNTS + AMOUNTS:
                c[k] += r[k] or 0
    shape = lambda c: {**{k: int(c[k]) for k in COUNTS}, **{k: round(float(c[k]), 2) for k in AMOUNTS}}
    months = [{"month": m, **shape(c)} for m, c in sorted(by_month.items())]
    total = {k: sum(m[k] for m in months) for k in COUNTS + AMOUNTS}
    from .alerts import _stopped_facilities
    stopped = _stopped_facilities()   # service with Ghaf stopped: figures kept, never flagged
    names = {r.id: r.facility_name for r in db.execute(text("SELECT id, facility_name FROM facilities"))}
    facilities = sorted(({"id": f, "name": names.get(f, str(f)), "stopped": f in stopped, **shape(c)} for f, c in by_fac.items()),
                        key=lambda x: -x["net"])
    out = {"facility_id": facility_id[0] if facility_id and len(facility_id) == 1 else None,
           "facility_ids": list(facility_id) if facility_id else None, "date_from": d0.isoformat(), "date_to": d1.isoformat(),
           "total": total, "months": months, "facilities": facilities, "as_of": time.strftime("%Y-%m-%d %H:%M")}
    _cache[key] = (time.time(), out)
    if len(_cache) > 200:
        _cache.pop(min(_cache, key=lambda k: _cache[k][0]))
    return out


@router.get("/denied-breakdown")
def denied_breakdown(facility_id: Optional[str] = None, date_from: Optional[date] = None, date_to: Optional[date] = None,
                     db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Denied amount by reason and by payer for the chosen facilities. Same calculation as Denial trends and the
    facility link page; the rows add up to the Dashboard's Denied figure."""
    built = claim_cycle(facility_id, date_from, date_to, db, user)   # applies the user's facility scope
    fids = built["facility_ids"]
    if not fids:
        raise HTTPException(400, "Choose a facility")
    from .alerts import _dd_desc
    from .denial_trends import _aggregate
    from ..services.payer_names import payer_name
    d0, d1 = date.fromisoformat(built["date_from"]), date.fromisoformat(built["date_to"]) + timedelta(days=1)
    denied = float(built["total"]["denied"] or 0)
    codes, payers = {}, {}
    for f in fids:
        for r in _aggregate(db, f, None, d0, d1):
            codes[r["code"]] = codes.get(r["code"], 0.0) + r["amount"]
            p = payer_name(r["payer"]) or r["payer"]
            payers[p] = payers.get(p, 0.0) + r["amount"]

    def top(d):   # top 7 + "Other", so the rows add up to the Denied figure
        head = sorted(d.items(), key=lambda kv: -kv[1])[:7]
        rest = denied - sum(v for _, v in head)
        return [(k, v) for k, v in head if v >= 0.5] + ([("Other", rest)] if rest >= 1 else [])
    return {"denied": denied,
            "reasons": [{"name": k, "description": "All other reasons" if k == "Other" else _dd_desc(k), "amount": round(v, 2)}
                        for k, v in top(codes)],
            "payers": [{"name": k, "amount": round(v, 2)} for k, v in top(payers)]}
