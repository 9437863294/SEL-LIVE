"use client";

/** Correcting a draft or a request that was sent back, or a guarantee in the register. */

import {
  BGDenied,
  BGFailed,
  BGLoading,
  BGNotice,
  useBG,
  useBGRecords,
} from "@/components/bank-guarantee/bg-kit";
import {
  useBGMasters,
  type BGMasters,
} from "@/components/bank-guarantee/bg-masters";
import { BGRequestForm } from "@/components/bank-guarantee/request-form";
import { PageHeader } from "@/components/shared/page-header";
import { useEffect, useState } from "react";
import { BGDirectForm } from "@/components/bank-guarantee/direct-form";
import {
  BG_COLLECTIONS,
  bgToday,
  toBgDateInput,
  type BankGuarantee,
  type BGRequest,
} from "@/lib/bank-guarantee";
import { bgChangeRule } from "@/lib/bank-guarantee-config";
import {
  EDITABLE_BG_REQUEST,
  hasBGHistory,
} from "@/lib/bank-guarantee-service";

const NAMES = [BG_COLLECTIONS.requests, BG_COLLECTIONS.guarantees];
function EditBg({ bg, masters }: { bg: BankGuarantee; masters: BGMasters }) {
  const { settings } = useBG();
  const [history, setHistory] = useState<boolean | null>(null);
  useEffect(() => {
    let active = true;
    // Unable to tell: taken as something recorded, which allows less.
    hasBGHistory(bg.id).then(
      (found) => active && setHistory(found),
      () => active && setHistory(true),
    );
    return () => {
      active = false;
    };
  }, [bg.id]);
  if (history === null) return <BGLoading />;
  const rule = bgChangeRule(
    settings.data,
    {
      entryType: bg.entryType,
      status: bg.status,
      addedOn: toBgDateInput(bg.createdAt) || null,
    },
    history,
    bgToday(),
  );
  if (rule.edit) return <BGDirectForm masters={masters} bg={bg} rule={rule} />;
  return (
    <div className="space-y-4">
      <PageHeader
        backHref={`/bank-guarantee/${bg.id}`}
        backLabel="Back to the BG"
        title={`Edit ${bg.bankBgNumber}`}
      />
      <BGNotice>{rule.why}</BGNotice>
    </div>
  );
}

export default function BGEditRequest({ id }: { id: string }) {
  const { actor, may, waiting } = useBG();
  const mayBg = may("Edit", "BG Register");
  const allowed =
    may("Edit", "BG Requests") || may("Add", "BG Requests") || mayBg;
  const masters = useBGMasters(!waiting && allowed);
  const records = useBGRecords(NAMES, !waiting && allowed);
  if (waiting) return <BGLoading />;
  if (!allowed) return <BGDenied what="edit BG requests" />;
  if (masters.failed || records.failed)
    return (
      <BGFailed
        onRetry={() => {
          masters.reload();
          records.reload();
        }}
      />
    );
  if (masters.loading || records.loading) return <BGLoading />;
  const bg = records
    .rows<BankGuarantee>(BG_COLLECTIONS.guarantees)
    .find((row) => row.id === id);
  if (bg)
    return mayBg ? (
      <EditBg bg={bg} masters={masters} />
    ) : (
      <BGDenied what="edit a BG in the register" />
    );
  const request = records
    .rows<BGRequest>(BG_COLLECTIONS.requests)
    .find((row) => row.id === id);
  if (
    request &&
    !may("Edit", "BG Requests") &&
    request.createdBy !== actor.userId
  )
    return <BGDenied what="edit somebody else's BG request" />;
  if (!request || !EDITABLE_BG_REQUEST.includes(request.status))
    return (
      <div className="space-y-4">
        <PageHeader
          backHref={`/bank-guarantee/${id}`}
          backLabel="Back to the record"
          title="Edit BG Request"
        />
        <BGNotice>
          Only a draft, or a request that was sent back, can be edited.
        </BGNotice>
      </div>
    );
  return <BGRequestForm masters={masters} request={request} />;
}
