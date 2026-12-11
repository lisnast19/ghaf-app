"""
Clinician licence lookup for the Excel importers (added 11 Dec 2026).

Some facility Excel exports give only the clinician's NAME. The importers used to turn every such name into a
made-up placeholder ID (CLN + 8 digits). Now they first look for the real licence, and only fall back to the
placeholder when no certain match exists:

  1. the same name already has exactly one real licence at the same facility in our claims;
  2. the facility is a Dubai (DHA-F) facility, the name matches exactly one DHA licence in the eClaimLink
     clinician list kept with the report scripts (assets/eclaimlink_clinicians.csv + clinician_names.csv),
     and that licence already appears somewhere in our claims or activity lines.

A real licence that appears on the claim's activity lines still replaces a placeholder later
(see import_claim_activity.py), as before.
"""
from __future__ import annotations

import csv
import hashlib
import re
from collections import defaultdict

_TITLES = re.compile(r"^(DR\.?|MR\.?|MRS\.?|MS\.?)\s+")


def norm_name(name) -> str:
    s = re.sub(r"\s+", " ", str(name or "").upper().replace(".", ". ")).strip()
    s = _TITLES.sub("", s)
    return re.sub(r"\s+", " ", s.replace(".", "")).strip()


def is_real_licence(lic) -> bool:
    s = str(lic or "").strip().upper()
    return bool(s) and not s.startswith("CLN") and s != "UNKNOWN"


_LIC = re.compile(r"^(DHA-P-\d+|MOHD?\d+|MOHV\d+|(SHA)?HPL\d+|D\d{4,})$", re.I)


def looks_like_licence(v) -> bool:
    """True when a 'Clinician' cell holds a licence number rather than a name."""
    return bool(_LIC.match(str(v or "").strip()))


def placeholder_id(name) -> str:
    """Stable placeholder for a name with no known licence. md5, not hash(): Python's hash() changes per run."""
    if not name or not str(name).strip():
        return "UNKNOWN"
    digest = int(hashlib.md5(str(name).strip().upper().encode()).hexdigest(), 16) % (10 ** 8)
    return f"CLN{digest:08d}"


class ClinicianResolver:
    def __init__(self, fetch):
        """fetch(sql) -> list of row tuples, from whichever DB connection the importer holds."""
        self.dubai = {fid for fid, lic in fetch("SELECT id, coalesce(license_id, '') FROM facilities")
                      if str(lic).upper().startswith("DHA-F")}
        self.known = defaultdict(set)            # (facility_id, name) -> real licences
        for fid, nm, cid in fetch("""SELECT facility_id, clinician_name, upper(trim(clinician_id)) FROM claims
                                     WHERE coalesce(trim(clinician_name), '') <> '' AND clinician_id IS NOT NULL
                                     GROUP BY 1, 2, 3"""):
            if is_real_licence(cid):
                self.known[(fid, norm_name(nm))].add(cid)
        # licences seen anywhere in our data: an eClaimLink match is used only if the licence is one of these,
        # so an inactive or unrelated registration with the same name is never picked (e.g. Jegadeesan, 11 Dec 2026)
        self.seen = {str(x[0]).strip().upper() for x in fetch(
            """SELECT DISTINCT clinician_id FROM claims UNION SELECT DISTINCT clinician_id FROM claim_activities""")
            if x[0]}
        self.ecl = defaultdict(set)              # name -> licences (eClaimLink + names sent by facilities)
        try:
            from .resub_worklist import asset_path
            for fn in ("eclaimlink_clinicians.csv", "clinician_names.csv"):
                try:
                    with open(asset_path(fn), newline="") as fh:
                        for r in csv.DictReader(fh):
                            lic = (r.get("license") or "").strip().upper()
                            if lic and r.get("name"):
                                self.ecl[norm_name(r["name"])].add(lic)
                except OSError:
                    pass
        except Exception:
            pass
        self.stats = defaultdict(int)

    def resolve(self, facility_id, name, licence=None) -> str:
        """Real licence from the file if given, else a certain lookup by name, else the placeholder."""
        if is_real_licence(licence):
            return str(licence).strip()
        n = norm_name(name)
        if not n:
            return "UNKNOWN"
        s = self.known.get((facility_id, n), ())
        if len(s) == 1:
            self.stats["same facility"] += 1
            return next(iter(s))
        if facility_id in self.dubai and not s:
            e = [x for x in self.ecl.get(n, ()) if x.startswith("DHA-P-") and x in self.seen]
            if len(e) == 1:
                self.stats["eClaimLink"] += 1
                return e[0]
        self.stats["placeholder"] += 1
        return placeholder_id(name)

    def remember(self, facility_id, name, licence):
        """Learn a licence seen during this import so later rows of the same file can use it."""
        if is_real_licence(licence) and norm_name(name):
            self.known[(facility_id, norm_name(name))].add(str(licence).strip().upper())

    def summary(self) -> str:
        return ", ".join(f"{k}: {v}" for k, v in sorted(self.stats.items())) or "no name-only rows"


def from_session(db) -> ClinicianResolver:
    from sqlalchemy import text
    return ClinicianResolver(lambda sql: db.execute(text(sql)).fetchall())


def from_raw(raw_conn) -> ClinicianResolver:
    def fetch(sql):
        cur = raw_conn.cursor()
        cur.execute(sql)
        rows = cur.fetchall()
        cur.close()
        return rows
    return ClinicianResolver(fetch)
