"use client";

/**
 * The document screens for MDCC, DI, GRN and MVAC — one implementation, four stages.
 *
 * These four stages differ in vocabulary, not in shape: present a quantity against PO lines, then
 * record what was accepted. The stage definition in `project-management-supply-ledger.ts` supplies
 * the wording and the screens supply the behaviour, so a fix to one lands on all four.
 *
 * This is the door the pages come in by. The screens are in files of their own:
 *  - `supply-document-new` raises a document and finishes a draft of one;
 *  - `supply-document-register` lists them, with `-details` under a row, `-decision-dialog` to
 *    record an outcome and `-files` for what is kept with it;
 *  - `supply-document-shared` holds what every screen starts from: the project, the balances, and
 *    what is shown while there is nothing to show.
 */

export { SupplyDocumentNew } from "@/components/project-management/supply-document-new";
export { SupplyDocumentRegister } from "@/components/project-management/supply-document-register";
export {
  SUPPLY_STAGE_CHROME,
  hrefWith,
  useSupplyProject,
  type SupplyStageChrome,
} from "@/components/project-management/supply-document-shared";
