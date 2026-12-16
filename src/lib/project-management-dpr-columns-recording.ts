/**
 * Daily Progress › Record progress and Log — the tables whose columns can be shown or hidden
 * (Settings › Columns). Part of `DPR_TABLES` (`project-management-dpr-columns.ts`), which explains
 * the rules.
 */

import type { DprTableDef } from "./project-management-dpr-columns.ts";

export const DPR_RECORDING_TABLES: readonly DprTableDef[] = [
  {
    id: "record-sheet",
    label: "Work done",
    group: "Record progress",
    where: "Record progress › Sheet",
    columns: [
      { id: "slNo", label: "SL No", locked: true },
      { id: "line", label: "BOQ line / sub-item", locked: true },
      { id: "unit", label: "Unit" },
      { id: "planned", label: "Planned" },
      { id: "doneBoq", label: "Done / BOQ" },
      { id: "actual", label: "Actual", locked: true },
      { id: "remarks", label: "Remarks" },
      { id: "remove", label: "Remove", locked: true },
    ],
  },
  {
    id: "record-completed-lines",
    label: "Already complete",
    group: "Record progress",
    where: "Record progress › Sheet",
    columns: [
      { id: "slNo", label: "SL No", locked: true },
      { id: "line", label: "BOQ line", locked: true },
      { id: "unit", label: "Unit" },
      { id: "planned", label: "Planned" },
      { id: "doneBoq", label: "Done / BOQ" },
      { id: "why", label: "Why it needs nothing today" },
      { id: "add", label: "Add to sheet", locked: true },
    ],
  },
  {
    id: "progress-records",
    label: "Progress records",
    group: "Record progress",
    where: "Record progress › Records",
    columns: [
      { id: "slNo", label: "SL No", locked: true },
      { id: "date", label: "Date", locked: true },
      { id: "scope", label: "Scope" },
      { id: "lines", label: "BOQ lines" },
      { id: "worked", label: "Worked" },
      { id: "behind", label: "Behind plan" },
      { id: "plannedValue", label: "Planned value" },
      { id: "actualValue", label: "Actual value" },
      { id: "manpower", label: "Manpower" },
      { id: "status", label: "Status" },
      { id: "preparedBy", label: "Prepared by" },
      { id: "action", label: "Action", locked: true },
    ],
  },
  {
    id: "progress-record",
    label: "BOQ lines on this record",
    group: "Record progress",
    where: "Record progress › A record (and Log › A record)",
    columns: [
      { id: "slNo", label: "SL No", locked: true },
      { id: "line", label: "BOQ line", locked: true },
      { id: "unit", label: "Unit" },
      { id: "planned", label: "Planned" },
      { id: "actual", label: "Actual" },
      { id: "vsPlan", label: "vs plan" },
      { id: "rate", label: "Rate" },
      { id: "plannedValue", label: "Planned value" },
      { id: "actualValue", label: "Actual value" },
      { id: "remarks", label: "Remarks" },
    ],
  },
  {
    id: "progress-record-plant",
    label: "Plant",
    group: "Record progress",
    where: "Record progress › A record (and Log › A record)",
    columns: [
      { id: "slNo", label: "SL No", locked: true },
      { id: "plant", label: "Plant", locked: true },
      { id: "deployed", label: "Deployed" },
      { id: "runningHours", label: "Running h" },
      { id: "idleHours", label: "Idle h" },
    ],
  },
  {
    id: "log",
    label: "Sheets",
    group: "Record progress",
    where: "Log",
    columns: [
      { id: "slNo", label: "SL No", locked: true },
      { id: "date", label: "Date", locked: true },
      { id: "scope", label: "Scope" },
      { id: "lines", label: "BOQ lines" },
      { id: "worked", label: "Worked" },
      { id: "behind", label: "Behind" },
      { id: "valueDone", label: "Value done" },
      { id: "manpower", label: "Manpower" },
      { id: "lostHours", label: "Lost hrs" },
      { id: "status", label: "Status" },
      { id: "preparedBy", label: "Prepared by" },
      { id: "action", label: "Action", locked: true },
    ],
  },
];
