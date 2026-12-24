/**
 * The vendor comparison of an RFQ as an Excel file: the rates item by item, and what each vendor's
 * quote comes to with its terms.
 *
 * An item a vendor did not quote says so; a 0 in that cell would be averaged and sorted as a price.
 *
 * Pure (no Firebase, no React) so the contents are unit-tested.
 */

import type { RfqComparison } from "./project-management-rfq-comparison.ts";
import { excelDate } from "./project-management-indent-register.ts";
import { rfqItemRef } from "./project-management-rfq-register.ts";
import { rankLabel } from "./project-management-rfq-terms.ts";
import { toNumber } from "./quantity-format.ts";
import type { ExcelColumn, ExcelSheet } from "./report-excel.ts";

const MONEY = "#,##0.00";
const DATE = "dd-mmm-yyyy";

const NOT_QUOTED = "Not quoted";

export function comparisonSheets(comparison: RfqComparison): ExcelSheet[] {
  const { vendors, awaiting, lines } = comparison;

  const itemColumns: ExcelColumn[] = [
    { header: "BOQ SL No", key: "boqSlNo", width: 14 },
    { header: "Description", key: "description", width: 60 },
    { header: "Unit", key: "unit", width: 10 },
    { header: "Quantity", key: "qty", width: 12 },
    { header: "BOQ Rate (Rs)", key: "boqRate", width: 16, numFmt: MONEY },
    ...vendors.flatMap(({ vendorName }, index): ExcelColumn[] => [
      { header: `${vendorName}: Rate (Rs)`, key: `rate${index}`, width: 20, numFmt: MONEY },
      { header: `${vendorName}: Amount (Rs)`, key: `amount${index}`, width: 20, numFmt: MONEY },
    ]),
    { header: "Lowest Rate (Rs)", key: "lowestRate", width: 16, numFmt: MONEY },
    { header: "Lowest From", key: "lowestFrom", width: 30 },
    { header: "Awarded To", key: "awardedTo", width: 30 },
    { header: "Awarded Rate (Rs)", key: "awardedRate", width: 16, numFmt: MONEY },
  ];

  const itemRows: Array<Record<string, unknown>> = lines.map(({ item, cells, lowestRate, boqRate }) => ({
    boqSlNo: rfqItemRef(item) === "—" ? "" : rfqItemRef(item),
    description: item.description,
    unit: item.unit,
    qty: item.qty,
    boqRate: boqRate ?? "",
    ...Object.fromEntries(
      cells.flatMap((cell, index) => [
        [`rate${index}`, cell?.rate ?? NOT_QUOTED],
        [`amount${index}`, cell?.amount ?? ""],
      ]),
    ),
    lowestRate: lowestRate ?? "",
    lowestFrom: vendors
      .filter((_, index) => cells[index]?.isLowest)
      .map((vendor) => vendor.vendorName)
      .join(", "),
    awardedTo: item.awardedVendorName ?? "",
    awardedRate: item.awardedVendorId ? toNumber(item.awardedRate) : "",
  }));
  itemRows.push({
    description: "Basic total",
    ...Object.fromEntries(vendors.map((vendor, index) => [`amount${index}`, vendor.basicTotal])),
  });

  const vendorColumns: ExcelColumn[] = [
    { header: "Position", key: "position", width: 16 },
    { header: "Vendor", key: "vendor", width: 34 },
    { header: "Quote", key: "quote", width: 12 },
    { header: "Items Quoted", key: "quotedItems", width: 13 },
    { header: "Basic Total (Rs)", key: "basic", width: 18, numFmt: MONEY },
    { header: "Discount (Rs)", key: "discount", width: 16, numFmt: MONEY },
    { header: "Packing and Forwarding (Rs)", key: "packing", width: 18, numFmt: MONEY },
    { header: "Freight (Rs)", key: "freight", width: 16, numFmt: MONEY },
    { header: "Insurance (Rs)", key: "insurance", width: 16, numFmt: MONEY },
    { header: "Landed Cost, without GST (Rs)", key: "landed", width: 20, numFmt: MONEY },
    { header: "Above the Lowest (Rs)", key: "aboveLowest", width: 18, numFmt: MONEY },
    { header: "Above the BOQ (Rs)", key: "aboveBoq", width: 18, numFmt: MONEY },
    { header: "GST %", key: "gst", width: 8 },
    { header: "To Pay, with GST (Rs)", key: "cash", width: 20, numFmt: MONEY },
    { header: "Payment Terms", key: "payment", width: 30 },
    { header: "Delivery", key: "delivery", width: 24 },
    { header: "Quote Date", key: "dated", width: 14, numFmt: DATE },
    { header: "Valid Until", key: "validity", width: 14, numFmt: DATE },
    { header: "Remarks", key: "remarks", width: 40 },
  ];
  const vendorRows: Array<Record<string, unknown>> = [
    ...vendors.map((vendor) => {
      const { quote } = vendor;
      return {
        position: rankLabel(comparison, vendor),
        vendor: vendor.vendorName,
        quote: "Received",
        quotedItems: vendor.quotedItems,
        basic: vendor.basicTotal,
        discount: toNumber(quote.discountAmount),
        packing: toNumber(quote.packingForwardingAmount),
        freight: toNumber(quote.freightAmount),
        insurance: toNumber(quote.insuranceAmount),
        landed: vendor.landedCost,
        aboveLowest: vendor.aboveLowest ?? "",
        aboveBoq: vendor.aboveBoq ?? "",
        gst: toNumber(quote.gstPct) || "",
        cash: vendor.cashOutflow,
        payment: quote.paymentTerms ?? "",
        delivery: quote.deliveryTime ?? "",
        dated: excelDate(quote.submittedDate ?? ""),
        validity: excelDate(quote.validityDate ?? ""),
        remarks: quote.remarks ?? "",
      };
    }),
    ...awaiting.map(({ vendorName }) => ({ vendor: vendorName, quote: "Waiting" })),
  ];

  return [
    { name: "Rates", columns: itemColumns, rows: itemRows },
    { name: "Vendors", columns: vendorColumns, rows: vendorRows },
  ];
}
