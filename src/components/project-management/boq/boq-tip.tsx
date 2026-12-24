import type { ReactNode } from "react";
import { InfoTip } from "@/components/shared/info-tip";

/**
 * The (i) beside a label or a title on the BOQ pages. It takes no more room in its line than the
 * picture, but a thumb has 36 pixels to hit.
 */
export function BoqTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <InfoTip label={label} className="hr-inline-action -m-2.5 h-9 w-9">
      {children}
    </InfoTip>
  );
}
