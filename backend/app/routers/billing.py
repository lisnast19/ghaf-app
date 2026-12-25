"""
Facility billing: due date, reminder and cutoff, per facility.

GET  /api/billing                         — Super Admin: every facility with its billing dates and status
PUT  /api/billing/{facility_id}           — Super Admin: set or change the cycle and dates
DELETE /api/billing/{facility_id}         — Super Admin: remove billing dates (no reminders, no cutoff)
POST /api/billing/{facility_id}/paid      — Super Admin: payment received, move both dates on by one cycle
GET  /api/billing/notice                  — clinic logins: payment reminders for their own facilities

The cutoff itself is enforced in security.allowed_facility_ids (clinic logins) and portal._get_portal_token (links).
Super Admin and Ghaf staff are never cut off; fetching and reports data are not affected.
"""
import calendar
from datetime import date, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Facility, User
from ..security import dubai_today, get_current_user, is_clinic_user, require_roles
from .facilities import _log_changes

router = APIRouter(prefix="/api/billing", tags=["billing"])
MONTHS = {"monthly": 1, "quarterly": 3, "yearly": 12}


def ensure_table(bind) -> None:
    with bind.begin() as c:
        c.execute(text("""CREATE TABLE IF NOT EXISTS facility_billing (
            facility_id INTEGER PRIMARY KEY REFERENCES facilities(id) ON DELETE CASCADE,
            cycle       VARCHAR(12) NOT NULL CHECK (cycle IN ('monthly','quarterly','yearly')),
            due_date    DATE NOT NULL,
            due_day     INTEGER NOT NULL,
            cutoff_date DATE NOT NULL,
            remind_days INTEGER NOT NULL DEFAULT 7,
            updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
            CHECK (cutoff_date > due_date))"""))


class BillingIn(BaseModel):
    cycle: Literal["monthly", "quarterly", "yearly"]
    due_date: date
    cutoff_date: date
    remind_days: int = Field(7, ge=0, le=60)

    @model_validator(mode="after")
    def _order(self):
        if self.cutoff_date <= self.due_date:
            raise ValueError("The cutoff date must be after the due date")
        return self


def next_due(due: date, due_day: int, cycle: str) -> date:
    """Same day of the month, one cycle later (31 Jan -> 28 Feb -> 31 Mar)."""
    m = due.month - 1 + MONTHS[cycle]
    y, m = due.year + m // 12, m % 12 + 1
    return date(y, m, min(due_day, calendar.monthrange(y, m)[1]))


def status_of(r, today: date) -> str:
    if today >= r["cutoff_date"]:
        return "cut_off"
    if today > r["due_date"]:
        return "overdue"
    return "due_soon" if today >= r["due_date"] - timedelta(days=r["remind_days"]) else "ok"


def _row(db, fid):
    return db.execute(text("SELECT * FROM facility_billing WHERE facility_id = :f"), {"f": fid}).mappings().first()


def _fac(db, fid) -> Facility:
    f = db.get(Facility, fid)
    if not f or fid == 1:
        raise HTTPException(status_code=404, detail="Facility not found")
    return f


FIELDS = ("cycle", "due_date", "cutoff_date", "remind_days")


def _save(db, request, me, fac, new: dict, action="update"):
    old = _row(db, fac.id)
    db.execute(text("""INSERT INTO facility_billing(facility_id, cycle, due_date, due_day, cutoff_date, remind_days)
        VALUES (:f, :cycle, :due_date, :due_day, :cutoff_date, :remind_days)
        ON CONFLICT (facility_id) DO UPDATE SET cycle = EXCLUDED.cycle, due_date = EXCLUDED.due_date, due_day = EXCLUDED.due_day,
            cutoff_date = EXCLUDED.cutoff_date, remind_days = EXCLUDED.remind_days, updated_at = now()"""), {**new, "f": fac.id})
    ch = [(k, old[k] if old else None, new[k]) for k in FIELDS if not old or old[k] != new[k]]
    if ch:
        _log_changes(db, request, me, fac.id, "billing", "Billing", action, ch)
    db.commit()


@router.get("")
def list_billing(db: Session = Depends(get_db), _: User = Depends(require_roles("admin"))):
    today = dubai_today()
    rows = db.execute(text("""SELECT f.id, f.facility_name AS name, b.cycle, b.due_date, b.due_day, b.cutoff_date, b.remind_days
        FROM facilities f LEFT JOIN facility_billing b ON b.facility_id = f.id
        WHERE f.is_active AND f.id <> 1 ORDER BY f.facility_name""")).mappings().all()
    out = []
    for r in rows:
        d = dict(r)
        if r["cycle"]:
            nd = next_due(r["due_date"], r["due_day"], r["cycle"])
            d.update(status=status_of(r, today), next_due=nd, next_cutoff=nd + (r["cutoff_date"] - r["due_date"]))
        else:
            d["status"] = None
        out.append(d)
    return out


@router.get("/notice")
def notice(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Reminders for the signed-in clinic login. Includes facilities already cut off, so the user knows why one is missing."""
    if not is_clinic_user(user):
        return []
    today = dubai_today()
    rows = db.execute(text("""SELECT b.*, f.facility_name AS name FROM facility_billing b JOIN facilities f ON f.id = b.facility_id
        WHERE f.is_active AND EXISTS (SELECT 1 FROM user_facility_access a WHERE a.user_id = :u
              AND (a.facility_id = f.id OR a.group_id = f.group_id)) ORDER BY b.due_date, f.facility_name"""), {"u": user.id}).mappings().all()
    return [{"facility_id": r["facility_id"], "name": r["name"], "status": s, "due_date": r["due_date"], "cutoff_date": r["cutoff_date"]}
            for r in rows if (s := status_of(r, today)) != "ok"]


@router.put("/{facility_id}")
def set_billing(facility_id: int, payload: BillingIn, request: Request, db: Session = Depends(get_db),
                me: User = Depends(require_roles("admin"))):
    fac, old = _fac(db, facility_id), _row(db, facility_id)
    new = payload.model_dump()
    new["due_day"] = old["due_day"] if old and old["due_date"] == payload.due_date else payload.due_date.day
    _save(db, request, me, fac, new)
    return {"ok": True}


@router.post("/{facility_id}/paid")
def mark_paid(facility_id: int, payload: dict, request: Request, db: Session = Depends(get_db),
              me: User = Depends(require_roles("admin"))):
    fac, r = _fac(db, facility_id), _row(db, facility_id)
    if not r:
        raise HTTPException(status_code=400, detail="Set the billing dates first")
    # the due date being paid must be the one on screen, so a double click can't skip a cycle
    if payload.get("due_date") != r["due_date"].isoformat():
        raise HTTPException(status_code=409, detail="The billing dates have changed. Refresh the page and check again.")
    nd = next_due(r["due_date"], r["due_day"], r["cycle"])
    _save(db, request, me, fac, {"cycle": r["cycle"], "due_date": nd, "due_day": r["due_day"], "remind_days": r["remind_days"],
                                 "cutoff_date": nd + (r["cutoff_date"] - r["due_date"])}, action="paid")
    return {"ok": True}


@router.delete("/{facility_id}")
def clear_billing(facility_id: int, request: Request, db: Session = Depends(get_db), me: User = Depends(require_roles("admin"))):
    fac, r = _fac(db, facility_id), _row(db, facility_id)
    if r:
        db.execute(text("DELETE FROM facility_billing WHERE facility_id = :f"), {"f": facility_id})
        _log_changes(db, request, me, fac.id, "billing", "Billing", "delete", [(k, r[k], None) for k in FIELDS])
        db.commit()
    return {"ok": True}
