/** The JMC log as Excel sheets: one row for a certificate, and one for each line on it. */

import { jmcHolders } from "@/components/jmc/jmc-certificate-details";
import type { JmcWorkflowStepLike } from "@/lib/project-management-jmc-dashboard";
import { excelDay, excelMoment } from "@/lib/project-management-jmc-desk";
import { jmcStageDates, type JmcRecord } from "@/lib/project-management-jmc-register";
import type { ExcelSheet } from "@/lib/report-excel";

export const EXCEL_DAY = "dd-mmm-yyyy";
export const EXCEL_QTY = "#,##0.###";
export const EXCEL_MONEY = "#,##0.00";
export const EXCEL_PERCENT = "0.0%";

/** 45.2 as Excel keeps a percentage; blank where there is none. */
export const excelPercent = (value: number | null): number | null => (value === null ? null : value / 100);

export function jmcLogSheet(
  records: readonly JmcRecord[],
  steps: readonly JmcWorkflowStepLike[],
  people: ReadonlyArray<{ id: string; name?: string; email?: string }>,
): ExcelSheet {
  return {
    name: "JMC log",
    columns: [
      { header: "JMC No.", key: "jmcNo", width: 24 },
      { header: "JMC Date", key: "date", width: 14, numFmt: EXCEL_DAY },
      { header: "Work order", key: "woNo", width: 22 },
      { header: "Raised by", key: "raisedBy", width: 24 },
      { header: "Items", key: "items", width: 8 },
      // Two stages may share a name, so the key is the stage's place.
      ...steps.map((step, index) => ({ header: step.name, key: `stage${index}`, width: 18, numFmt: EXCEL_DAY })),
      { header: "JMC Value", key: "value", width: 18, numFmt: EXCEL_MONEY },
      { header: "Certified Value", key: "certified", width: 18, numFmt: EXCEL_MONEY },
      { header: "Certified %", key: "certifiedPct", width: 12, numFmt: EXCEL_PERCENT },
      { header: "Stage", key: "stage", width: 26 },
      { header: "With", key: "holders", width: 30 },
      { header: "Due", key: "due", width: 20, numFmt: "dd-mmm-yyyy hh:mm" },
      { header: "Status", key: "status", width: 14 },
    ],
    rows: records.map((record) => ({
      jmcNo: record.jmcNo,
      date: excelDay(record.date),
      woNo: record.woNo,
      raisedBy: record.raisedBy,
      items: record.lines.length,
      ...Object.fromEntries(
        jmcStageDates(record.entry, steps).map((date, index) => [`stage${index}`, excelDay(date)]),
      ),
      value: record.value,
      certified: record.certified,
      certifiedPct: excelPercent(record.certifiedPct),
      stage: record.stage,
      holders: record.place.kind === "stage" ? jmcHolders(record, people) || "Nobody" : "",
      due: excelMoment(record.deadline),
      status: record.status,
    })),
  };
}

export function jmcLinesSheet(records: readonly JmcRecord[]): ExcelSheet {
  return {
    name: "Items",
    columns: [
      { header: "JMC No.", key: "jmcNo", width: 24 },
      { header: "JMC Date", key: "date", width: 14, numFmt: EXCEL_DAY },
      { header: "Status", key: "status", width: 14 },
      { header: "BOQ SL No", key: "boqSlNo", width: 14 },
      { header: "ERP SL No", key: "erpSlNo", width: 14 },
      { header: "Description", key: "description", width: 60 },
      { header: "Scope 1", key: "scope1", width: 18 },
      { header: "Scope 2", key: "scope2", width: 18 },
      { header: "Unit", key: "unit", width: 10 },
      { header: "BOQ qty", key: "boqQty", width: 14, numFmt: EXCEL_QTY },
      { header: "Certified before", key: "before", width: 16, numFmt: EXCEL_QTY },
      { header: "Executed qty", key: "executed", width: 14, numFmt: EXCEL_QTY },
      { header: "Certified qty", key: "certified", width: 14, numFmt: EXCEL_QTY },
      { header: "Rate", key: "rate", width: 14, numFmt: EXCEL_MONEY },
      { header: "Executed amount", key: "amount", width: 18, numFmt: EXCEL_MONEY },
      { header: "Certified amount", key: "certifiedAmount", width: 18, numFmt: EXCEL_MONEY },
    ],
    rows: records.flatMap((record) =>
      record.lines.map((line) => ({
        jmcNo: record.jmcNo,
        date: excelDay(record.date),
        status: record.status,
        boqSlNo: line.boqSlNo,
        erpSlNo: line.erpSlNo,
        description: line.description,
        scope1: line.scope1,
        scope2: line.scope2,
        unit: line.unit,
        boqQty: line.boqQty || null,
        before: line.certifiedBefore,
        executed: line.executedQty,
        // Blank, not 0: nobody has certified it yet.
        certified: line.certifiedQty,
        rate: line.rate,
        amount: line.amount,
        certifiedAmount: line.certifiedQty === null ? null : line.certifiedAmount,
      })),
    ),
  };
}
