"use client";

/** New BG Request, and Add BG to Register: one page, a tab for each when a person may do both. */

import { useState } from "react";
import {
  BGDenied,
  BGFailed,
  BGLoading,
  useBG,
} from "@/components/bank-guarantee/bg-kit";
import { useBGMasters } from "@/components/bank-guarantee/bg-masters";
import { BGDirectForm } from "@/components/bank-guarantee/direct-form";
import { BGRequestForm } from "@/components/bank-guarantee/request-form";
import { InfoTip } from "@/components/shared/info-tip";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

type Entry = "request" | "direct";

export default function NewBGRequestForm({
  initialEntry,
}: {
  /** Which of the two the page opens on. Left out, the module's approval setting decides. */
  initialEntry?: Entry;
}) {
  const { may, mayAddDirect, settings, waiting } = useBG();
  const [chosen, setChosen] = useState(initialEntry);
  const mayRequest = may("Add", "BG Requests");
  const masters = useBGMasters(!waiting && (mayRequest || mayAddDirect));
  if (waiting) return <BGLoading />;
  if (!mayRequest && !mayAddDirect)
    return <BGDenied what="add bank guarantees" />;
  if (masters.failed) return <BGFailed onRetry={masters.reload} />;
  if (masters.loading) return <BGLoading />;
  const entry: Entry = !mayAddDirect
    ? "request"
    : !mayRequest
      ? "direct"
      : (chosen ?? (settings.approvalRequired ? "request" : "direct"));
  const tabs = mayRequest && mayAddDirect && (
    <div className="flex items-center gap-2">
      <Tabs value={entry} onValueChange={(value) => setChosen(value as Entry)}>
        <TabsList>
          <TabsTrigger value="request">New request</TabsTrigger>
          <TabsTrigger value="direct">Already issued</TabsTrigger>
        </TabsList>
      </Tabs>
      <InfoTip label="About new request and already issued">
        {settings.approvalRequired
          ? "A new request goes for approval, then to BG Issuance. A BG the bank has already issued goes straight to the register."
          : "Approval is turned off in BG Settings. A new request goes to BG Issuance as soon as it is submitted. A BG the bank has already issued goes straight to the register."}
      </InfoTip>
    </div>
  );
  // Both stay in place, one hidden: what was typed in a tab is still there on coming back to it.
  return (
    <>
      {mayRequest && (
        <div hidden={entry !== "request"}>
          <BGRequestForm
            masters={masters}
            tabs={tabs}
            active={entry === "request"}
          />
        </div>
      )}
      {mayAddDirect && (
        <div hidden={entry !== "direct"}>
          <BGDirectForm
            masters={masters}
            tabs={tabs}
            active={entry === "direct"}
          />
        </div>
      )}
    </>
  );
}
