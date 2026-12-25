"""
Clinic sign-up: owners send their clinic, login and portal details; the Super Admin reviews and opens the login.

POST /api/signup                          — public: send a sign-up request with the two licences (rate limited)
GET  /api/signup/requests/{id}/documents/{kind} — Super Admin: download a licence
GET  /api/signup/requests                 — Super Admin: all requests, never with passwords
POST /api/signup/requests/{id}/reveal     — Super Admin: show the portal passwords once needed (who and when is recorded)
POST /api/signup/requests/{id}/approve    — Super Admin: create the clinic (or pick one already set up) and open the owner's view-only login
POST /api/signup/requests/{id}/reject     — Super Admin: close the request

Portal passwords and licences are encrypted in the database. Passwords are erased when a request is approved or
rejected; licences are kept for approved clinics and erased for rejected ones.
A clinic is created only on the live site: the Mac collects new clinics from there before its nightly fetch
(~/ghaf-server-sync/pull_new_facilities.sh), so facility numbers stay the same on both.
"""
import base64
import hashlib
import re
from datetime import timedelta
from typing import Literal, Optional

from cryptography.fernet import Fernet, InvalidToken
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator
from sqlalchemy import func, text
from sqlalchemy.orm import Session

from ..config import get_settings
from ..database import get_db
from ..models import Facility, User
from ..security import dubai_today, hash_password, require_roles
from .billing import BillingIn, _save as save_billing
from .facilities import _log_changes

router = APIRouter(prefix="/api/signup", tags=["signup"])
PER_IP_HOUR, PER_DAY = 5, 60
MAX_FILE = 5 * 1024 * 1024
DOCS = {"trade_licence": "trade licence", "facility_licence": "facility licence"}
# Real type read from the first bytes: the name and type sent by the browser are not trusted
TYPES = [(b"%PDF-", "application/pdf", "pdf"), (b"\xff\xd8\xff", "image/jpeg", "jpg"), (b"\x89PNG\r\n\x1a\n", "image/png", "png")]


def ensure_table(bind) -> None:
    with bind.begin() as c:
        create_table(c)


def create_table(c) -> None:
    c.execute(text("""CREATE TABLE IF NOT EXISTS signup_requests (
        id            SERIAL PRIMARY KEY,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
        status        VARCHAR(10) NOT NULL DEFAULT 'new' CHECK (status IN ('new','approved','rejected')),
        clinic_name   VARCHAR(200) NOT NULL,
        licence_no    VARCHAR(50)  NOT NULL,
        regulator     VARCHAR(10)  NOT NULL,
        billing_cycle VARCHAR(12)  NOT NULL DEFAULT 'monthly',
        contact_name  VARCHAR(150) NOT NULL,
        email         VARCHAR(255) NOT NULL,
        phone         VARCHAR(30)  NOT NULL,
        password_hash VARCHAR(255),
        dha_username  VARCHAR(100),
        dha_secret    TEXT,
        riayati_username VARCHAR(100),
        riayati_secret   TEXT,
        client_ip     VARCHAR(64),
        facility_id   INTEGER,
        closed_at     TIMESTAMPTZ,
        closed_by     VARCHAR(255),
        revealed_at   TIMESTAMPTZ,
        revealed_by   VARCHAR(255))"""))
    c.execute(text("ALTER TABLE signup_requests ADD COLUMN IF NOT EXISTS billing_cycle VARCHAR(12) NOT NULL DEFAULT 'monthly'"))

    c.execute(text("""CREATE TABLE IF NOT EXISTS signup_documents (
        id         SERIAL PRIMARY KEY,
        request_id INTEGER NOT NULL REFERENCES signup_requests(id) ON DELETE CASCADE,
        kind       VARCHAR(20) NOT NULL CHECK (kind IN ('trade_licence','facility_licence')),
        mime       VARCHAR(40) NOT NULL,
        size       INTEGER NOT NULL,
        data       BYTEA NOT NULL,
        UNIQUE (request_id, kind))"""))


def _box() -> Fernet:
    key = hashlib.sha256(b"signup-portal-secrets:" + get_settings().JWT_SECRET_KEY.encode()).digest()
    return Fernet(base64.urlsafe_b64encode(key))


def _seal(v: Optional[str]) -> Optional[str]:
    return _box().encrypt(v.encode()).decode() if v else None


def _open(v: Optional[str]) -> Optional[str]:
    if not v:
        return None
    try:
        return _box().decrypt(v.encode()).decode()
    except InvalidToken:
        raise HTTPException(409, "This password can no longer be read. Please ask the clinic to send it again.")


class SignupIn(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    clinic_name: str = Field(min_length=2, max_length=200)
    licence_no: str = Field(min_length=2, max_length=50)
    regulator: Literal["DHA", "MOHAP"]
    billing_cycle: Literal["monthly", "quarterly", "yearly"] = "monthly"
    contact_name: str = Field(min_length=2, max_length=150)
    email: str = Field(max_length=255, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    phone: str = Field(min_length=7, max_length=30, pattern=r"^[0-9+() \-]+$")
    password: str = Field(min_length=10, max_length=72)
    dha_username: str = Field("", max_length=100)
    dha_password: str = Field("", max_length=100)
    riayati_username: str = Field("", max_length=100)
    riayati_password: str = Field("", max_length=100)
    consent: bool
    website: str = Field("", max_length=200)      # hidden on the page; only bots fill it in

    @field_validator("password")
    @classmethod
    def _bytes(cls, v):
        if len(v.encode()) > 72:
            raise ValueError("Password is too long")
        return v

    @model_validator(mode="after")
    def _pairs(self):
        if not self.consent:
            raise ValueError("Please confirm that you are authorised to share these details")
        for name in ("dha", "riayati"):
            if bool(getattr(self, f"{name}_username")) != bool(getattr(self, f"{name}_password")):
                raise ValueError("Enter both the portal username and password, or leave both empty")
        return self


def _ip(request: Request) -> str:
    return (request.headers.get("cf-connecting-ip") or (request.client.host if request.client else "") or "?")[:64]


def _read(up: UploadFile, kind: str):
    data = up.file.read(MAX_FILE + 1)
    if len(data) > MAX_FILE:
        raise HTTPException(413, f"The {DOCS[kind]} file is larger than 5 MB")
    mime = next((m for sig, m, _ in TYPES if data.startswith(sig)), None)
    if not mime:
        raise HTTPException(422, f"The {DOCS[kind]} must be a PDF, JPG or PNG file")
    return kind, mime, data


@router.post("", status_code=201)
def sign_up(request: Request, details: str = Form(max_length=5000), trade_licence: UploadFile = File(),
            facility_licence: UploadFile = File(), db: Session = Depends(get_db)):
    try:
        p = SignupIn.model_validate_json(details)
    except ValidationError as e:                       # say what is wrong without sending the typed values back
        raise HTTPException(422, [{"loc": x["loc"], "msg": x["msg"]} for x in e.errors(include_input=False, include_context=False)])
    files = [_read(trade_licence, "trade_licence"), _read(facility_licence, "facility_licence")]
    done = {"ok": True}
    if p.website:
        return done
    ip = _ip(request)
    db.execute(text("SELECT pg_advisory_xact_lock(728311)"))      # count and insert as one step
    mine, day = db.execute(text("""SELECT count(*) FILTER (WHERE client_ip = :ip AND created_at > now() - interval '1 hour'),
        count(*) FROM signup_requests WHERE created_at > now() - interval '1 day'"""), {"ip": ip}).one()
    if mine >= PER_IP_HOUR or day >= PER_DAY:
        raise HTTPException(429, "Too many sign-ups right now. Please try again later or contact Ghaf.")
    rid = db.execute(text("""INSERT INTO signup_requests (clinic_name, licence_no, regulator, billing_cycle, contact_name, email, phone, password_hash,
            dha_username, dha_secret, riayati_username, riayati_secret, client_ip)
        VALUES (:clinic_name, :licence_no, :regulator, :billing_cycle, :contact_name, :email, :phone, :pw, :du, :ds, :ru, :rs, :ip) RETURNING id"""),
        dict(clinic_name=p.clinic_name, licence_no=p.licence_no, regulator=p.regulator, billing_cycle=p.billing_cycle, contact_name=p.contact_name,
             email=p.email.lower(), phone=p.phone, pw=hash_password(p.password), ip=ip,
             du=p.dha_username or None, ds=_seal(p.dha_password), ru=p.riayati_username or None, rs=_seal(p.riayati_password))).scalar()
    for kind, mime, data in files:
        db.execute(text("INSERT INTO signup_documents (request_id, kind, mime, size, data) VALUES (:r, :k, :m, :s, :d)"),
                   {"r": rid, "k": kind, "m": mime, "s": len(data), "d": _box().encrypt(data)})
    db.commit()
    return done


admin = require_roles("admin")


def _get(db: Session, rid: int, lock: bool = False):
    r = db.execute(text("SELECT * FROM signup_requests WHERE id = :i" + (" FOR UPDATE" if lock else "")), {"i": rid}).mappings().first()
    if not r:
        raise HTTPException(404, "Sign-up request not found")
    return r


@router.get("/requests")
def list_requests(db: Session = Depends(get_db), user: User = Depends(admin)):
    return [dict(r) for r in db.execute(text("""SELECT id, created_at, status, clinic_name, licence_no, regulator, billing_cycle, contact_name,
        email, phone, dha_username, dha_secret IS NOT NULL has_dha, riayati_username, riayati_secret IS NOT NULL has_riayati,
        facility_id, closed_at, closed_by, revealed_at, revealed_by,
        (SELECT min(f.id) FROM facilities f WHERE f.is_active AND lower(f.license_id) = lower(licence_no)) known_facility_id,
        ARRAY(SELECT kind FROM signup_documents d WHERE d.request_id = signup_requests.id) documents
        FROM signup_requests ORDER BY (status = 'new') DESC, created_at DESC LIMIT 500""")).mappings()]


@router.get("/requests/{rid}/documents/{kind}")
def document(rid: int, kind: Literal["trade_licence", "facility_licence"], db: Session = Depends(get_db), user: User = Depends(admin)):
    d = db.execute(text("SELECT mime, data FROM signup_documents WHERE request_id = :r AND kind = :k"), {"r": rid, "k": kind}).first()
    if not d:
        raise HTTPException(404, "Document not found")
    try:
        data = _box().decrypt(bytes(d.data))
    except InvalidToken:
        raise HTTPException(409, "This file can no longer be read. Please ask the clinic to send it again.")
    ext = next(e for _, m, e in TYPES if m == d.mime)
    return Response(data, media_type=d.mime, headers={"Content-Disposition": f'attachment; filename="{kind}_{rid}.{ext}"',
                                                      "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store"})


@router.get("/requests/waiting")
def waiting(db: Session = Depends(get_db), user: User = Depends(admin)):
    return {"count": db.execute(text("SELECT count(*) FROM signup_requests WHERE status = 'new'")).scalar()}


@router.post("/requests/{rid}/reveal")
def reveal(rid: int, response: Response, db: Session = Depends(get_db), user: User = Depends(admin)):
    r = _get(db, rid, lock=True)
    out = {"dha_password": _open(r["dha_secret"]), "riayati_password": _open(r["riayati_secret"])}
    db.execute(text("UPDATE signup_requests SET revealed_at = now(), revealed_by = :u WHERE id = :i"), {"u": user.email, "i": rid})
    db.commit()
    response.headers["Cache-Control"] = "no-store"
    return out


def _close(db: Session, rid: int, status: str, user: User, facility_id: Optional[int] = None):
    db.execute(text("""UPDATE signup_requests SET status = :s, facility_id = :f, closed_at = now(), closed_by = :u,
        password_hash = NULL, dha_secret = NULL, riayati_secret = NULL WHERE id = :i"""),
        {"s": status, "f": facility_id, "u": user.email, "i": rid})


class ApproveIn(BaseModel):
    facility_id: Optional[int] = None         # empty = create the clinic from the request
    billing: Optional[BillingIn] = None       # empty = no payment dates yet


def _code(db: Session, name: str) -> str:
    base = re.sub(r"[^A-Z0-9]+", "-", name.upper()).strip("-")[:16].strip("-") or "CLINIC"
    taken = set(db.execute(text("SELECT facility_code FROM facilities")).scalars())
    return next(c for c in [base, *(f"{base}-{n}" for n in range(2, 1000))] if c not in taken)


def _create_clinic(db: Session, r) -> Facility:
    if get_settings().ENVIRONMENT != "production":
        raise HTTPException(409, "New clinics are created on the live site. Here you can only choose one that already exists.")
    same = db.query(Facility).filter(func.lower(Facility.license_id) == r["licence_no"].lower()).first()
    if same:
        raise HTTPException(409, f"{same.facility_name} already has this licence number. Choose it from the list instead.")
    f = Facility(facility_code=_code(db, r["clinic_name"]), facility_name=r["clinic_name"], license_id=r["licence_no"],
                 eclaimlink_username=r["dha_username"] or "", credential_key=_open(r["dha_secret"]) or "",
                 riayati_username=r["riayati_username"], riayati_password=_open(r["riayati_secret"]), is_active=True)
    db.add(f)
    db.flush()
    return f


@router.post("/requests/{rid}/approve")
def approve(rid: int, p: ApproveIn, request: Request, db: Session = Depends(get_db), user: User = Depends(admin)):
    r = _get(db, rid, lock=True)
    if r["status"] != "new":
        raise HTTPException(409, "This request is already closed")
    if db.query(User.id).filter(func.lower(User.email) == r["email"]).first():
        raise HTTPException(409, "A login with this email already exists. Add the facility to it on the Users page instead.")
    if p.facility_id is None:
        fac = _create_clinic(db, r)
        _log_changes(db, request, user, fac.id, "facility", fac.facility_name, "create",
                     [(k, None, getattr(fac, k)) for k in ("facility_code", "facility_name", "license_id", "eclaimlink_username",
                                                           "credential_key", "riayati_username", "riayati_password") if getattr(fac, k)])
    else:
        fac = db.get(Facility, p.facility_id)
        if not fac or not fac.is_active or fac.id == 1:
            raise HTTPException(422, "Choose an active facility")
    u = User(email=r["email"], full_name=r["contact_name"], hashed_password=r["password_hash"], role="viewer", is_active=True,
             expires_at=dubai_today() + timedelta(days=365))
    db.add(u)
    db.flush()
    db.execute(text("INSERT INTO user_facility_access (user_id, facility_id) VALUES (:u, :f)"), {"u": u.id, "f": fac.id})
    _close(db, rid, "approved", user, fac.id)
    if p.billing:
        save_billing(db, request, user, fac, {**p.billing.model_dump(), "due_day": p.billing.due_date.day})
    db.commit()
    return {"ok": True, "email": r["email"], "facility": fac.facility_name, "created": p.facility_id is None}


@router.post("/requests/{rid}/reject")
def reject(rid: int, db: Session = Depends(get_db), user: User = Depends(admin)):
    if _get(db, rid, lock=True)["status"] != "new":
        raise HTTPException(409, "This request is already closed")
    _close(db, rid, "rejected", user)
    db.execute(text("DELETE FROM signup_documents WHERE request_id = :r"), {"r": rid})
    db.commit()
    return {"ok": True}
