"""
denial_patterns.py — evidence for the Denial intelligence page (/calibration).

One pass over the claims treated in the chosen period (original treatment date, default Last 12 months - the
Dashboard period) that have at least one RA. Dashboard basis: each line's denied AED = the claim's denied after
resubmissions (claim_outcome) spread over its coded lines; code = the line's latest denial code. All rates are
denied AED / remitted AED. RAs are never de-duplicated (ra_file_id is reused across a claim's RAs).
Resubmission success = AED recovered of the AED denied at first RA, on lines resubmitted and answered.
From that it builds pattern cards: code family, payer-specific, diagnosis-service mismatch, repeat tests
(presub_queries.REPEAT_TESTS), consultation follow-up (7 / 28-day rule), missing prior authorization.
Every card keeps FACTS (counts, rates, amounts) apart from the interpretation (cause / action).

Computing takes ~25 s for all facilities, so the result is cached for an hour and refreshed in a
background thread while the stale copy is served (first call after start returns {"warming": true}).
"""
from __future__ import annotations

import threading
import time
from collections import defaultdict

from sqlalchemy import text

from .denial_codes import denial_description
from .presub_queries import REPEAT_TESTS

TTL = 3600
_CACHE: dict = {"t": 0.0, "data": None, "busy": False, "err": None}
_LOCK = threading.Lock()

CONSULT_RX = r"^(9|10|11)(\.0[12])?$"
FAMILIES = ("MNEC", "AUTH", "CODE", "PRCE", "CLAI", "DUPL", "ELIG", "TIME", "COPY", "NCOV", "BENX")

_SETUP = [
    # Dashboard basis: claims treated in the period (original treatment date) with at least one RA; each line's
    # denied = the claim's denied after resubmissions (Final Rejection + Resub Rejected, claim_outcome) spread over
    # its coded lines by (line net - all payments); code = the line's latest denial code. RAs are NOT de-duplicated
    # (ra_file_id is reused across a claim's RAs).
    """CREATE TEMP TABLE dp_l AS
    WITH c AS (
      SELECT o.lid id, o.facility_id, o.claim_id, o.enc0::date enc, coalesce(cl.member_id, '') member_id,
             upper(coalesce(nullif(cl.receiver_id,''), cl.payer_id)) payer, o.denied cden
      FROM claim_outcome(current_date) o JOIN claims cl ON cl.id = o.lid
      WHERE o.remitted AND o.enc0 >= :d0 AND o.enc0 < :d1),
    -- the full set of service lines: latest correction, else the original submission (a resubmission or
    -- reconciliation often carries only the denied lines)
    full_sub AS (SELECT DISTINCT ON (x.facility_id, x.claim_id) x.facility_id, x.claim_id, x.id
                 FROM claims x JOIN c USING (facility_id, claim_id)
                 WHERE x.resubmission_key IN ('', 'correction')
                 ORDER BY x.facility_id, x.claim_id, (x.resubmission_key = 'correction') DESC,
                          x.submission_date DESC NULLS LAST, x.id DESC),
    rs AS (SELECT x.facility_id, x.claim_id, min(x.submission_date) first_resub
           FROM claims x JOIN c USING (facility_id, claim_id) WHERE x.resubmission_key <> '' GROUP BY 1, 2),
    r AS (SELECT r.id, r.facility_id, r.claim_id, r.ra_date AS remittance_date FROM remittances r JOIN c USING (facility_id, claim_id)),
    g AS (SELECT r.facility_id, r.claim_id, ad.activity_id, sum(coalesce(ad.paid_amount, 0)) paid,
                 max(ad.activity_code) ract, max(coalesce(ad.net, ad.gross, 0)) rnet,
                 min(r.remittance_date) first_ra, max(r.remittance_date) last_ra,
                 (array_agg(nullif(ad.denial_code, '') ORDER BY r.remittance_date DESC, r.id DESC)
                    FILTER (WHERE nullif(ad.denial_code, '') IS NOT NULL))[1] code,
                 (array_agg(coalesce(ad.paid_amount, 0) ORDER BY r.remittance_date, r.id))[1] first_paid
          FROM r JOIN remittance_activity_details ad ON ad.remittance_id_fk = r.id GROUP BY 1, 2, 3),
    l0 AS (
      SELECT c.facility_id fid, c.claim_id, c.id cpk, c.enc, c.member_id, c.payer, c.cden,
             coalesce(a.activity_code, g.ract) act, coalesce(a.net, g.rnet, 0) net, g.paid, g.first_ra, g.last_ra, g.first_paid, g.code,
             coalesce(nullif(a.authorization_id, ''), '') auth,
             CASE WHEN g.code IS NOT NULL THEN greatest(coalesce(a.net, g.rnet, 0) - g.paid, 0) ELSE 0 END un,
             (rs.first_resub > g.first_ra AND g.last_ra > rs.first_resub) AS rs_ra
      FROM c JOIN g ON g.facility_id = c.facility_id AND g.claim_id = c.claim_id
      LEFT JOIN full_sub fs ON fs.facility_id = c.facility_id AND fs.claim_id = c.claim_id
      LEFT JOIN claim_activities a ON a.claim_id_fk = coalesce(fs.id, c.id) AND a.activity_id = g.activity_id
      LEFT JOIN rs ON rs.facility_id = c.facility_id AND rs.claim_id = c.claim_id),
    l1 AS (SELECT *, sum(un) OVER w tot, count(code) OVER w ncoded FROM l0
           WINDOW w AS (PARTITION BY fid, claim_id))
    SELECT fid, claim_id, cpk, enc, member_id, payer, act, net, paid, first_ra, last_ra, first_paid, auth, rs_ra,
           d.den, CASE WHEN d.den > 0.01 THEN upper(code) END code,
           CASE WHEN net - first_paid > 0.01 THEN upper(code) END acode,
           NULL::int gap, false rep
    FROM l1, LATERAL (SELECT CASE WHEN cden <= 0.01 OR code IS NULL THEN 0
                                  WHEN tot > 0.01 THEN un * cden / tot ELSE cden / ncoded END den) d""",
    "ANALYZE dp_l",
    """CREATE TEMP TABLE dp_dx AS SELECT DISTINCT ON (d.claim_id_fk) d.claim_id_fk cpk, d.diagnosis_code dx
       FROM claim_diagnoses d JOIN (SELECT DISTINCT cpk FROM dp_l) u ON u.cpk = d.claim_id_fk
       WHERE d.diagnosis_type = 'Primary' ORDER BY d.claim_id_fk, d.sequence_no""",
    "ANALYZE dp_dx",
    f"""CREATE TEMP TABLE dp_h AS SELECT DISTINCT c.member_id, a.activity_code code, c.encounter_start::date d
       FROM claims c JOIN claim_activities a ON a.claim_id_fk = c.id
       WHERE c.encounter_start >= current_date - 365 - 180 AND coalesce(c.member_id, '') <> ''
         AND (a.activity_code = ANY(:rep) OR a.activity_code ~ '{CONSULT_RX}')""",
    "CREATE INDEX ON dp_h (member_id, code, d)",
    "ANALYZE dp_h",
    # repeat test within the payer interval (same member, any facility)
    """UPDATE dp_l l SET rep = true WHERE l.act = ANY(:rep) AND l.member_id <> '' AND EXISTS (
         SELECT 1 FROM dp_h h WHERE h.member_id = l.member_id AND h.code = l.act AND h.d < l.enc
           AND h.d >= l.enc - CASE l.act WHEN '80061' THEN :d80061 ELSE :d83036 END)""",
    # days since the previous consultation of the same member (any facility, 60-day look-back)
    f"""UPDATE dp_l l SET gap = l.enc - (SELECT max(h.d) FROM dp_h h WHERE h.member_id = l.member_id
           AND h.code ~ '{CONSULT_RX}' AND h.d < l.enc AND h.d >= l.enc - 60)
       WHERE l.act ~ '^(9|10|11)$' AND l.net > 0 AND l.member_id <> ''""",
]

_AGG = """
    SELECT fid, payer, act, code, acode, count(*) n, sum(net) net,
           sum(den) den_amt, sum(den) fin_amt,
           count(*) FILTER (WHERE acode IS NOT NULL AND rs_ra) rs_n,
           count(*) FILTER (WHERE acode IS NOT NULL AND rs_ra AND net - paid <= 0.01) rs_paid,
           coalesce(sum(net - first_paid) FILTER (WHERE acode IS NOT NULL AND rs_ra), 0) rs_den,
           coalesce(sum(greatest(least(paid - first_paid, net - first_paid), 0)) FILTER (WHERE acode IS NOT NULL AND rs_ra), 0) rs_rec,
           count(*) FILTER (WHERE auth = '') no_auth,
           count(*) FILTER (WHERE auth = '' AND left(code, 4) = 'AUTH') no_auth_den,
           count(*) FILTER (WHERE left(code, 4) = 'AUTH') auth_den,
           coalesce(sum(net) FILTER (WHERE auth = ''), 0) no_auth_net,
           coalesce(sum(den) FILTER (WHERE auth = '' AND left(code, 4) = 'AUTH'), 0) no_auth_den_amt,
           coalesce(sum(den) FILTER (WHERE left(code, 4) = 'AUTH'), 0) auth_den_amt,
           CASE WHEN act = ANY(:rep) THEN rep END rep,
           CASE WHEN gap IS NULL THEN NULL WHEN gap <= 7 THEN 'le7' WHEN gap <= 28 THEN 'd8_28' ELSE 'gt28' END gapb
    FROM dp_l GROUP BY fid, payer, act, code, acode, 20, 21"""

_DXAGG = """
    SELECT l.fid, l.act, x.dx, count(*) n, count(*) FILTER (WHERE left(l.code, 4) IN ('MNEC', 'CODE')) den,
           sum(l.net) net, sum(CASE WHEN left(l.code, 4) IN ('MNEC', 'CODE') THEN l.den ELSE 0 END) den_amt
    FROM dp_l l JOIN dp_dx x USING (cpk) GROUP BY 1, 2, 3 HAVING count(*) >= 10"""

# worst still-unpaid lines per facility x family (+ repeat / follow-up lines) for the per-claim list
_SAMPLES = """
    SELECT * FROM (
      SELECT fid, claim_id, act, code, payer, enc, first_ra, round(den::numeric, 2) unpaid,
             rep, gap, x.dx,
             row_number() OVER (PARTITION BY fid, CASE WHEN rep THEN 'REP' WHEN gap <= 28 THEN 'FUP'
                                ELSE left(code, 4) END ORDER BY den DESC, first_ra DESC) rn
      FROM dp_l LEFT JOIN dp_dx x USING (cpk)
      WHERE code IS NOT NULL AND den > 0.01) s WHERE rn <= 8"""

# Dashboard denial % per facility for the same period (exact claim-level figures)
_FAC = """
    SELECT facility_id fid, coalesce(sum(net), 0) rnet, coalesce(sum(denied), 0) den
    FROM claim_outcome(current_date) WHERE remitted AND enc0 >= :d0 AND enc0 < :d1 GROUP BY 1"""


def _compute(db, d0, d1) -> dict:
    t0 = time.time()
    p = {"rep": list(REPEAT_TESTS), "d80061": REPEAT_TESTS["80061"][1], "d83036": REPEAT_TESTS["83036"][1],
         "d0": d0, "d1": d1}
    from . import claim_cycle
    claim_cycle.ensure(db)
    try:
        for s in _SETUP:
            db.execute(text(s), p)
        agg = [dict(r._mapping) for r in db.execute(text(_AGG), p)]
        dx = [dict(r._mapping) for r in db.execute(text(_DXAGG))]
        smp = [dict(r._mapping) for r in db.execute(text(_SAMPLES))]
        fac = {r.fid: (float(r.rnet), float(r.den)) for r in db.execute(text(_FAC), p)}
        asof = db.execute(text("SELECT max(first_ra) FROM dp_l")).scalar()
    finally:
        db.rollback()   # drops nothing permanent; temp tables go with the transaction / connection
        for t in ("dp_l", "dp_dx", "dp_h"):
            try:
                db.execute(text(f"DROP TABLE IF EXISTS {t}"))
            except Exception:
                pass
        db.commit()
    for rows in (agg, dx):
        for r in rows:
            for k, v in r.items():
                if hasattr(v, "as_integer_ratio") and not isinstance(v, (int, float)):
                    r[k] = float(v)
    for r in smp:
        r["unpaid"] = float(r["unpaid"]); r["enc"] = str(r["enc"]); r["first_ra"] = str(r["first_ra"])
    return {"agg": agg, "dx": dx, "samples": smp, "fac": fac, "date_from": str(d0), "date_to": str(d1),
            "as_of": str(asof) if asof else None,
            "computed_at": time.strftime("%Y-%m-%d %H:%M"), "compute_s": round(time.time() - t0, 1)}


_PCACHE: dict = {}   # (d0, d1 exclusive) -> {"t", "data", "busy", "err"}


def _refresh(session_factory, key):
    db = session_factory()
    try:
        data = _compute(db, *key)
        with _LOCK:
            _PCACHE[key].update(t=time.time(), data=data, err=None)
    except Exception as e:  # keep serving the stale copy
        with _LOCK:
            _PCACHE[key]["err"] = str(e)
    finally:
        db.close()
        with _LOCK:
            _PCACHE[key]["busy"] = False


def get_data(session_factory, force: bool = False, wait: bool = False, d0=None, d1=None):
    """Cached dataset for the treatment-date period [d0, d1); refreshed in the background when older than TTL."""
    import datetime as _dt
    t = _dt.date.today()
    if d0 is None:
        y, m = t.year, t.month - 11
        while m <= 0:
            m += 12; y -= 1
        d0 = _dt.date(y, m, 1)
    if d1 is None:
        d1 = t + _dt.timedelta(days=1)
    key = (d0, d1)
    with _LOCK:
        c = _PCACHE.setdefault(key, {"t": 0.0, "data": None, "busy": False, "err": None})
        stale = force or c["data"] is None or time.time() - c["t"] > TTL
        start = stale and not c["busy"]
        if start:
            c["busy"] = True
        if len(_PCACHE) > 12:   # keep the cache small
            for k in sorted(_PCACHE, key=lambda k: _PCACHE[k]["t"])[:len(_PCACHE) - 12]:
                if k != key and not _PCACHE[k]["busy"]:
                    _PCACHE.pop(k, None)
    if start:
        if wait:
            _refresh(session_factory, key)
        else:
            threading.Thread(target=_refresh, args=(session_factory, key), daemon=True).start()
    return c["data"], c["busy"], c["err"]


# ---------------------------------------------------------------------------------------------------------
# cards
# ---------------------------------------------------------------------------------------------------------
FAMILY_TEXT = {
    "MNEC": ("Payer judged the service not medically necessary for the coded diagnosis.",
             "Clinicians: document the indication and code the diagnosis that supports the service before billing."),
    "AUTH": ("Prior approval missing, invalid or not matching the billed service.",
             "Clinic admin: take approval before the service and put the approval number on every line it covers."),
    "CODE": ("Coding error: code combination, modifier or diagnosis specificity rejected.",
             "Coders: correct the code / diagnosis pairing and resubmit with the corrected codes."),
    "PRCE": ("Price above the payer's contracted tariff or package.",
             "Billing: load the payer's current price list in the ERP; underpaid-to-tariff lines are rarely recovered."),
    "CLAI": ("Claim data problem (missing / invalid field, attachment or member detail).",
             "Billing: fix the field or attach the document and resubmit — usually recovered."),
    "DUPL": ("Payer sees the service as already billed (same member, date, code).",
             "Billing: check for a genuine double bill before resubmitting; resubmit only true separate services with a note."),
    "ELIG": ("Member not eligible / not covered on the service date.",
             "Front desk: verify eligibility at registration; resubmit with corrected member / card details."),
    "TIME": ("Submission or resubmission after the payer's time limit.",
             "Billing: submit by the 15th and resubmit within 21 days of the RA."),
    "COPY": ("Patient share / co-pay not deducted as per policy.",
             "Front desk: collect the co-pay per the member's policy; recovery from payer is rare."),
    "NCOV": ("Service not covered by the member's plan.",
             "Front desk: check plan benefits before the service; bill the patient where allowed."),
    "BENX": ("Benefit limit exhausted.", "Front desk: check remaining benefit before the service."),
}


def _pct(a, b):
    return round(100.0 * a / b, 1) if b else None


def _resub(rows):
    n = sum(r["rs_n"] for r in rows); paid = sum(r["rs_paid"] for r in rows)
    den = sum(r["rs_den"] for r in rows); rec = sum(r["rs_rec"] for r in rows)
    if not n:
        return None
    rp = _pct(rec, den) or 0.0      # AED recovered of the AED resubmitted (first-RA denial)
    verdict = "yes" if rp >= 40 else "selective" if rp >= 20 else "no"
    return {"n": n, "paid": paid, "paid_pct": rp, "recovered_pct": rp, "paid_lines_pct": _pct(paid, n),
            "denied_amt": round(den), "recovered_amt": round(rec), "verdict": verdict}


def _top(rows, key, k=3):
    s = defaultdict(lambda: [0, 0.0])
    for r in rows:
        s[r[key]][0] += r["n"]; s[r[key]][1] += r["den_amt"]
    return sorted(s.items(), key=lambda x: -x[1][1])[:k]


def _claims(samples, pred, k=8):
    out = [s for s in samples if pred(s)]
    out.sort(key=lambda s: (s["first_ra"], s["unpaid"]), reverse=True)
    return [{"facility_id": s["fid"], "claim_id": s["claim_id"], "activity_code": s["act"], "denial_code": s["code"],
             "payer": s["payer"], "encounter_date": s["enc"], "first_ra": s["first_ra"], "unpaid": s["unpaid"],
             "dx": s["dx"]} for s in out[:k]]


def build(data: dict, facility_id: int | None, stopped: set, pname=lambda x: x) -> dict:
    keep = (lambda f: f == facility_id) if facility_id else (lambda f: f not in stopped)
    A = [r for r in data["agg"] if keep(r["fid"])]
    S = [s for s in data["samples"] if keep(s["fid"])]
    DX = [r for r in data["dx"] if keep(r["fid"])]
    tot_n = sum(r["n"] for r in A); tot_net = sum(r["net"] for r in A)
    D = [r for r in A if r["code"]]
    den_n = sum(r["n"] for r in D); den_amt = sum(r["den_amt"] for r in D); fin_amt = sum(r["fin_amt"] for r in D)
    cards = []
    rem_all = sum(v[0] for f, v in (data.get("fac") or {}).items() if keep(f)) or tot_net

    # 1) code families
    fam_rows = defaultdict(list)
    for r in D:
        fam_rows[r["code"][:4]].append(r)
    for fam, rows in sorted(fam_rows.items(), key=lambda x: -sum(r["den_amt"] for r in x[1])):
        if fam not in FAMILIES:
            continue
        n = sum(r["n"] for r in rows); amt = sum(r["den_amt"] for r in rows)
        if amt < 500 or amt < 0.01 * den_amt:
            continue
        codes = _top([dict(r, code_=r["code"]) for r in rows], "code_", 3)
        payers = _top(rows, "payer", 3); acts = _top(rows, "act", 3)
        pay_share = payers[0][1][1] / amt if payers else 0
        act_share = acts[0][1][1] / amt if acts else 0
        facts = [f"AED {amt:,.0f} denied after resubmissions ({_pct(amt, den_amt)}% of all denied AED, "
                 f"{_pct(amt, rem_all)}% of remitted AED)",
                 f"{n:,} service lines"]
        cause = FAMILY_TEXT[fam][0]
        if pay_share >= 0.5:
            cause += f" Concentrated at {pname(payers[0][0])} ({pay_share:.0%} of the amount) — looks like that payer's policy."
        if act_share >= 0.3:
            cause += f" Mostly one service ({acts[0][0]}, {act_share:.0%})."
        cards.append({
            "id": f"fam-{fam}", "kind": "family", "family": fam,
            "title": f"{fam} — {denial_description(codes[0][0]) or codes[0][0]}" if codes else fam,
            "key_figure": {"value": round(amt), "label": "AED denied (after resubmissions)"},
            "facts": facts,
            "chips": ([{"label": f"{c} · AED {v[1]:,.0f}", "tone": "denied", "title": denial_description(c) or ""} for c, v in codes]
                      + [{"label": f"{pname(p)} · AED {v[1]:,.0f}", "tone": "ink"} for p, v in payers[:2]]
                      + [{"label": f"CPT {a} · AED {v[1]:,.0f}", "tone": "pending"} for a, v in acts[:2]]),
            "cause": cause, "action": FAMILY_TEXT[fam][1],
            "resub": _resub([r for r in A if (r["acode"] or "")[:4] == fam]),
            "claims": _claims(S, lambda s, f=fam: (s["code"] or "")[:4] == f and not s["rep"] and not (s["gap"] is not None and s["gap"] <= 28)),
        })

    # 2) payer-specific: one payer denies a service that the others pay
    # n/on = remitted AED (line net), d/od = denied AED; cnt = lines (evidence threshold)
    by_pa = defaultdict(lambda: [0.0, 0.0, 0, []])
    by_a = defaultdict(lambda: [0.0, 0.0, 0])
    for r in A:
        k = (r["payer"], r["act"]); by_pa[k][0] += r["net"]; by_pa[k][2] += r["n"]
        by_a[r["act"]][0] += r["net"]; by_a[r["act"]][2] += r["n"]
        if r["code"]:
            by_pa[k][1] += r["den_amt"]; by_pa[k][3].append(r); by_a[r["act"]][1] += r["den_amt"]
    ps = []
    for (p, a), (n, d, cnt, rows) in by_pa.items():
        on, od, ocnt = by_a[a][0] - n, by_a[a][1] - d, by_a[a][2] - cnt
        if cnt < 30 or ocnt < 100 or n <= 0 or on <= 0:
            continue
        pr, orr = d / n, od / on
        if pr >= 0.4 and pr >= 3 * max(orr, 0.01):
            ps.append((d, p, a, n, d, on, od, rows))
    for amt, p, a, n, d, on, od, rows in sorted(ps, key=lambda x: -x[0])[:4]:
        top = _top([dict(r, code_=r["code"]) for r in rows], "code_", 2)
        cards.append({
            "id": f"payer-{p}-{a}", "kind": "payer", "family": top[0][0][:4] if top else None,
            "title": f"{pname(p)} denies {a} that other payers pay",
            "key_figure": {"value": _pct(d, n), "label": f"% denied at {pname(p)} vs {_pct(od, on)}% elsewhere", "unit": "%"},
            "facts": [f"{pname(p)}: AED {d:,.0f} of AED {n:,.0f} remitted for {a} denied",
                      f"Other payers: AED {od:,.0f} of AED {on:,.0f} denied ({_pct(od, on)}%)"],
            "chips": [{"label": f"{c} · AED {v[1]:,.0f}", "tone": "denied", "title": denial_description(c) or ""} for c, v in top],
            "cause": "Same service, same facilities, very different outcome — a payer policy or contract rule, not a documentation slip.",
            "action": f"Agree the rule with {pname(p)} (contract / policy). Until then, check this service for {pname(p)} members before billing; resubmit only with new evidence.",
            "resub": _resub([r for r in A if r["payer"] == p and r["act"] == a and r["acode"]]),
            "claims": _claims(S, lambda s, p=p, a=a: s["payer"] == p and s["act"] == a),
        })

    # 3) repeat tests within interval
    for code, (name, days) in REPEAT_TESTS.items():
        rr = [r for r in A if r["act"] == code]
        rep = [r for r in rr if r["rep"]]; first = [r for r in rr if not r["rep"]]
        rc = sum(r["n"] for r in rep)
        rn, rd = sum(r["net"] for r in rep), sum(r["den_amt"] for r in rep)
        fn, fd = sum(r["net"] for r in first), sum(r["den_amt"] for r in first)
        if rc < 20:
            continue
        top = _top([dict(r, code_=r["code"]) for r in rep if r["code"]], "code_", 2)
        cards.append({
            "id": f"repeat-{code}", "kind": "repeat", "family": "MNEC",
            "title": f"{name} ({code}) repeated within {days} days",
            "key_figure": {"value": _pct(rd, rn), "label": f"% denied when repeated vs {_pct(fd, fn)}% otherwise", "unit": "%"},
            "facts": [f"{rc:,} repeat tests within {days} days: AED {rd:,.0f} of AED {rn:,.0f} remitted denied",
                      f"Not repeated: AED {fd:,.0f} of AED {fn:,.0f} denied ({_pct(fd, fn)}%)"],
            "chips": [{"label": f"{c} · AED {v[1]:,.0f}", "tone": "denied", "title": denial_description(c) or ""} for c, v in top],
            "cause": f"Payers allow one {name.lower()} per {days} days unless a clinical change is documented.",
            "action": f"Check the last {name.lower()} date before ordering; if repeated, document the reason (new symptoms, therapy change) in the case sheet.",
            "resub": _resub([r for r in rep if r["acode"]]),
            "claims": _claims(S, lambda s, c=code: s["rep"] and s["act"] == c),
        })

    # 4) consultation follow-up
    cons = [r for r in A if r["act"] in ("9", "10", "11")]
    b = {k: [r for r in cons if r["gapb"] == k] for k in ("le7", "d8_28")}
    base = [r for r in cons if r["gapb"] in (None, "gt28")]
    bn, bd = sum(r["net"] for r in base), sum(r["den_amt"] for r in base)
    st = {k: (sum(r["net"] for r in v), sum(r["den_amt"] for r in v), sum(r["den_amt"] for r in v)) for k, v in b.items()}
    if sum(r["n"] for r in b["le7"] + b["d8_28"]) >= 20:
        fu = [r for r in b["le7"] + b["d8_28"] if r["code"]]
        top = _top([dict(r, code_=r["code"]) for r in fu], "code_", 2)
        cards.append({
            "id": "consult-followup", "kind": "followup", "family": top[0][0][:4] if top else None,
            "title": "Full consultation billed soon after a previous visit",
            "key_figure": {"value": _pct(st["d8_28"][1], st["d8_28"][0]), "label": f"% denied at 8–28 days vs {_pct(bd, bn)}% for new visits", "unit": "%"},
            "facts": [f"≤7 days: AED {st['le7'][1]:,.0f} of AED {st['le7'][0]:,.0f} denied ({_pct(st['le7'][1], st['le7'][0])}%)",
                      f"8–28 days: AED {st['d8_28'][1]:,.0f} of AED {st['d8_28'][0]:,.0f} denied ({_pct(st['d8_28'][1], st['d8_28'][0])}%)",
                      f"No visit in 28 days: AED {bd:,.0f} of AED {bn:,.0f} ({_pct(bd, bn)}%) · AED {st['le7'][2] + st['d8_28'][2]:,.0f} denied"],
            "chips": [{"label": f"{c} · AED {v[1]:,.0f}", "tone": "denied", "title": denial_description(c) or ""} for c, v in top],
            "cause": "Payers expect a free follow-up (.01, net 0) within 7 days and a repeat consultation (.02) at 8–28 days, not a new full consultation.",
            "action": "Bill 9.01/10.01 (net 0) within 7 days and the .02 code at 8–28 days; the ERP should look up the last visit date.",
            "resub": _resub([r for r in b["le7"] + b["d8_28"] if r["acode"]]),
            "claims": _claims(S, lambda s: s["gap"] is not None and s["gap"] <= 28 and s["act"] in ("9", "10", "11")),
        })

    # 5) missing authorization
    na = sum(r["no_auth_net"] for r in A); nad = sum(r["no_auth_den_amt"] for r in A); ad_ = sum(r["auth_den_amt"] for r in A)
    wa, wad = tot_net - na, ad_ - nad
    if sum(r["auth_den"] for r in A) >= 20:
        cards.append({
            "id": "auth-missing", "kind": "auth", "family": "AUTH",
            "title": "Authorization denials: blank vs. filled approval number",
            "key_figure": {"value": _pct(nad, ad_), "label": "% of AUTH denied AED had no approval number on the line", "unit": "%"},
            "facts": [f"AUTH denial {_pct(nad, na)}% of remitted AED on lines without approval vs {_pct(wad, wa)}% with one",
                      f"AED {ad_:,.0f} AUTH-denied in total"],
            "chips": [],
            "cause": ("Most AUTH denials are lines billed without any approval — a front-office step was skipped."
                      if nad >= wad else
                      "Most AUTH denials carry an approval number — approvals are taken but do not match the billed service / dates."),
            "action": ("Make approval number mandatory in the ERP for approval-required services."
                       if nad >= wad else "Check approved codes, quantity and validity dates against what is billed before submission."),
            "resub": None, "claims": [],
        })

    # 6) diagnosis-service mismatch (MNEC/CODE)
    act_t = defaultdict(lambda: [0.0, 0.0, 0])
    for r in DX:
        act_t[r["act"]][0] += r["net"]; act_t[r["act"]][1] += r["den_amt"]; act_t[r["act"]][2] += r["n"]
    combo = defaultdict(lambda: [0.0, 0.0, 0])
    for r in DX:
        c = combo[(r["act"], r["dx"])]; c[0] += r["net"]; c[1] += r["den_amt"]; c[2] += r["n"]
    mm = []
    for (a, dx), (n, d, cnt) in combo.items():
        on, od, ocnt = act_t[a][0] - n, act_t[a][1] - d, act_t[a][2] - cnt
        if cnt >= 20 and ocnt >= 50 and n > 0 and on > 0 and d / n >= 0.5 and od / on <= d / n / 2:
            mm.append((d, a, dx, n, d, on, od))
    mm.sort(key=lambda x: -x[0])
    if mm:
        top = mm[:5]
        cards.append({
            "id": "dx-mismatch", "kind": "dx", "family": "MNEC",
            "title": "Service × principal diagnosis pairs that payers reject",
            "key_figure": {"value": round(sum(x[0] for x in top)), "label": "AED denied (MNEC/CODE) on the top pairs"},
            "facts": [f"{a} with {dx}: AED {d:,.0f} of AED {n:,.0f} denied ({_pct(d, n)}%) vs {_pct(od, on)}% with other diagnoses" for _, a, dx, n, d, on, od in top[:3]],
            "chips": [{"label": f"{a} + {dx}", "tone": "denied"} for _, a, dx, *_r in top],
            "cause": "The same service is paid with other principal diagnoses — the coded diagnosis does not justify it.",
            "action": "Clinicians: order these services only with a supporting diagnosis, or code the actual indication as principal.",
            "resub": _resub([r for r in A if (r["acode"] or "")[:4] in ("MNEC", "CODE")]),
            "claims": _claims(S, lambda s, keys={(x[1], x[2]) for x in top}: (s["act"], s["dx"]) in keys),
        })

    F = [v for f, v in (data.get("fac") or {}).items() if keep(f)]
    rnet = sum(v[0] for v in F); dden = sum(v[1] for v in F)
    return {
        "as_of": data["as_of"], "computed_at": data["computed_at"], "compute_s": data["compute_s"],
        "date_from": data.get("date_from"), "date_to": data.get("date_to"),
        "summary": {"lines": tot_n, "net": round(tot_net), "denied_lines": den_n,
                    "denied_rate": _pct(dden, rnet), "remitted": round(rnet), "denied_amt": round(dden),
                    "coded_denied_amt": round(den_amt), "final_unpaid": round(dden), "resub": _resub([r for r in A if r["acode"]])},
        "cards": cards,
    }
