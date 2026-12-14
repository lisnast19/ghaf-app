import { useEffect, useState } from "react";
import apiClient from "../api/client";
import MultiSelect, { toParam } from "./MultiSelect";

const selectClass = "gh-input w-full";

const labelClass = "gh-label mb-1.5 block";

// ── Main FilterBar ─────────────────────────────────────────────────────────
export default function FilterBar({ filters, onChange }) {
  const [options, setOptions] = useState({
    facilities: [],
    receivers: [],
    payers: [],
    encounter_types: [],
    departments: [],
  });

  useEffect(() => {
    apiClient
      .get("/analytics/filters")
      .then((res) => setOptions(res.data))
      .catch(() => {});
  }, []);

  const update = (key, value) => {
    onChange({ ...filters, [key]: value || undefined });
  };

  // facility_ids is stored as an array of ints in state, sent as comma-string to API
  const selectedFacilityIds = filters.facility_ids
    ? filters.facility_ids.split(",").map(Number).filter(Boolean)
    : [];

  const handleFacilityChange = (ids) => {
    if (ids.length === 0) {
      // Remove both facility keys
      const { facility_id, facility_ids, ...rest } = filters;
      onChange(rest);
    } else {
      const { facility_id, ...rest } = filters;
      onChange({ ...rest, facility_ids: ids.join(",") });
    }
  };

  // Multi-value filters are kept in `filters` as comma-joined strings (sent as-is to the API);
  // absent = all.
  const listOf = (key) => (filters[key] ? String(filters[key]).split(",") : []);
  const updateList = (key, arr) => update(key, toParam(arr));

  const reset = () => onChange({});

  return (
    <div className="rounded-lg border border-hairline bg-sage p-5">
      {/* Row 1: Entity filters */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5">
        <div>
          <label className={labelClass}>Facility</label>
          <MultiSelect
            options={options.facilities.map((f) => ({ value: f.id, label: f.name }))}
            value={selectedFacilityIds}
            onChange={(ids) => handleFacilityChange(ids.map(Number))}
            allLabel="All Facilities"
          />
        </div>

        <div>
          <label className={labelClass}>Receiver</label>
          <MultiSelect
            options={options.receivers.map((r) => ({ value: r.id, label: r.name }))}
            value={listOf("receiver_id")}
            onChange={(arr) => updateList("receiver_id", arr)}
            allLabel="All Receivers"
          />
        </div>

        <div>
          <label className={labelClass}>Payer</label>
          <MultiSelect
            options={options.payers.map((p) => ({ value: p.id, label: p.name }))}
            value={listOf("payer_id")}
            onChange={(arr) => updateList("payer_id", arr)}
            allLabel="All Payers"
          />
        </div>

        <div>
          <label className={labelClass}>Encounter Type</label>
          <MultiSelect
            options={options.encounter_types}
            value={listOf("encounter_type")}
            onChange={(arr) => updateList("encounter_type", arr)}
            allLabel="All Encounter Types"
          />
        </div>

        <div>
          <label className={labelClass}>Department</label>
          <MultiSelect
            options={options.departments}
            value={listOf("department")}
            onChange={(arr) => updateList("department", arr)}
            allLabel="All Departments"
          />
        </div>
      </div>

      {/* Row 2: Date filters */}
      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label className={labelClass}>Search Criteria</label>
          <select
            className={selectClass}
            value={filters.date_field || "treatment_date"}
            onChange={(e) => update("date_field", e.target.value)}
          >
            <option value="treatment_date">Treatment Date</option>
            <option value="remittance_date">Remittance Transaction Date</option>
          </select>
        </div>

        <div>
          <label className={labelClass}>
            {filters.date_field === "remittance_date" ? "Remittance Date From" : "Treatment Date From"}
          </label>
          <input
            type="date"
            className={selectClass}
            value={filters.date_from || ""}
            onChange={(e) => update("date_from", e.target.value)}
          />
        </div>

        <div>
          <label className={labelClass}>
            {filters.date_field === "remittance_date" ? "Remittance Date To" : "Treatment Date To"}
          </label>
          <input
            type="date"
            className={selectClass}
            value={filters.date_to || ""}
            onChange={(e) => update("date_to", e.target.value)}
          />
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between">
        <p className="text-xs text-slate-600">
          {filters.date_field === "remittance_date"
            ? "Remittance transaction date (DHPO posted date) applies to the Remittance Activity reports only; all other reports use treatment date"
            : "Filtering by treatment date"}
          {selectedFacilityIds.length > 0 && (
            <span className="ml-2 text-ghaf-600 font-medium">
              · {selectedFacilityIds.length} {selectedFacilityIds.length === 1 ? "facility" : "facilities"} selected
            </span>
          )}
        </p>
        <button
          type="button"
          onClick={reset}
          className="gh-btn-secondary gh-btn-sm bg-white"
        >
          Clear filters
        </button>
      </div>
    </div>
  );
}
