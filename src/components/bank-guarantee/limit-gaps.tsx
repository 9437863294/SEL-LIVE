"use client";

/** Bank Limits: the live BGs that no limit's used amount has in it, and counting them. */

import { useState } from "react";
import { Loader2, Plus } from "lucide-react";
import {
  BG_LIST,
  BG_PINNED,
  DateText,
  FormField,
  useBG,
  useBGRecords,
  type Row,
} from "@/components/bank-guarantee/bg-kit";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DataList, type ListColumn } from "@/components/shared/data-list";
import { FormDialog } from "@/components/shared/form-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { TableCard } from "@/components/shared/table-card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import {
  BG_COLLECTIONS,
  bgLabel,
  formatBgCurrency,
  type BankGuarantee,
} from "@/lib/bank-guarantee";
import {
  bgLimitGaps,
  limitForBG,
  limitShareOf,
  limitsOfBank,
  typedInLimit,
  type BGLimitGap,
  type BGLimitRow,
} from "@/lib/bank-guarantee-limits";
import {
  countBGsInLimit,
  raiseLimitToItsBGs,
} from "@/lib/bank-guarantee-service";

const NAMES = [BG_COLLECTIONS.guarantees, BG_COLLECTIONS.bankLimits];
const bgWord = (count: number) => (count === 1 ? "BG" : "BGs");
const Amount = ({ value, base }: { value: number; base: string }) => (
  <span className="whitespace-nowrap tabular-nums">
    {formatBgCurrency(value, base)}
  </span>
);

export default function BGLimitGaps({
  mayCount,
  onCounted,
}: {
  mayCount: boolean;
  onCounted: () => void;
}) {
  const { toast } = useToast();
  const { actor, organizationId, settings } = useBG();
  const { rows, loading, failed, reload } = useBGRecords(NAMES);
  const [linking, setLinking] = useState<BGLimitGap | null>(null);
  const [raising, setRaising] = useState<BGLimitGap | null>(null);
  if (loading || failed) return null;
  const bgs = rows<BankGuarantee>(BG_COLLECTIONS.guarantees).filter(
    (row) => row.organizationId === organizationId,
  );
  const limits = rows<BGLimitRow>(BG_COLLECTIONS.bankLimits);
  const gaps = bgLimitGaps(bgs, limits);
  if (!gaps.length) return null;

  const run = async (work: () => Promise<number>) => {
    try {
      const added = await work();
      toast({
        title: added
          ? `${formatBgCurrency(added, settings.baseCurrency)} added to BG used`
          : "Linked. BG used stays as it was",
      });
      reload();
      onCounted();
      return true;
    } catch (error) {
      toast({
        title: "That was not done",
        description: error instanceof Error ? error.message : "Try again.",
        variant: "destructive",
      });
      return false;
    }
  };
  const columns: ListColumn<BGLimitGap>[] = [
    { header: "Bank", mobile: "title", cell: (gap) => gap.bankName || "-" },
    {
      header: "Why",
      cell: (gap) =>
        gap.limit ? "Linked to the limit, but not added to it" : "Not linked to a limit",
    },
    { header: "BGs", align: "right", cell: (gap) => gap.bgs.length },
    {
      header: "Missing from BG used",
      align: "right",
      cell: (gap) => <Amount value={gap.amount} base={settings.baseCurrency} />,
    },
    ...(mayCount
      ? [
          {
            header: "Action",
            align: "right" as const,
            className: BG_PINNED,
            mobile: "footer" as const,
            cell: (gap: BGLimitGap) => (
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={`Count the BGs of ${gap.bankName}`}
                onClick={() => (gap.limit ? setRaising(gap) : setLinking(gap))}
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                Count Them
              </Button>
            ),
          },
        ]
      : []),
  ];
  return (
    <>
      <TableCard
        className={BG_LIST}
        title="BGs not counted in a limit"
        count={gaps.reduce((sum, gap) => sum + gap.bgs.length, 0)}
        noun="BG"
        description="Live BGs that no limit counts yet: added before the limit was, or without choosing one. A BG fully covered by a deposit may need no limit and can stay here."
        descriptionAs="info"
        scroll="natural"
      >
        <DataList frameless dense rows={gaps} columns={columns} />
      </TableCard>
      {linking && (
        <LinkDialog
          key={linking.id}
          gap={linking}
          limits={limits.filter(
            (row) =>
              ["BG", "COMBINED_BG_LC"].includes(String(row.limitType)) &&
              row.status === "ACTIVE",
          )}
          all={bgs}
          onClose={() => setLinking(null)}
          onCount={(input) => run(() => countBGsInLimit(input, actor))}
        />
      )}
      <ConfirmDialog
        open={Boolean(raising)}
        onOpenChange={(open) => !open && setRaising(null)}
        title="Add these BGs to BG used?"
        description={
          raising?.limit
            ? `${raising.bgs.length} live ${bgWord(raising.bgs.length)} linked to the ${raising.bankName} limit ${raising.bgs.length === 1 ? "comes" : "come"} to more than its BG used. BG used goes from ${formatBgCurrency(Number(raising.limit.bgUtilizedAmount || 0), settings.baseCurrency)} to ${formatBgCurrency(Number(raising.limit.bgUtilizedAmount || 0) + raising.amount, settings.baseCurrency)}.`
            : ""
        }
        confirmLabel="Count Them"
        onConfirm={async () => {
          const limitId = raising?.limit?.id;
          if (limitId && !(await run(() => raiseLimitToItsBGs(limitId, actor))))
            throw new Error("Not done");
        }}
      />
    </>
  );
}

function LinkDialog({
  gap,
  limits,
  all,
  onClose,
  onCount,
}: {
  gap: BGLimitGap;
  limits: BGLimitRow[];
  /** Every BG, to tell what of a limit's used amount was typed in. */
  all: BankGuarantee[];
  onClose: () => void;
  onCount: (input: {
    limitId: string;
    bgIds: string[];
    alreadyCounted: boolean;
  }) => Promise<boolean>;
}) {
  const { settings } = useBG();
  const money = (value: number) => formatBgCurrency(value, settings.baseCurrency);
  const [limitId, setLimitId] = useState(() => limitForBG(limits, gap));
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [answer, setAnswer] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const limit = limits.find((row) => row.id === limitId);
  const chosen = gap.bgs.filter((bg) => !left.has(bg.id));
  const amount = chosen.reduce((sum, bg) => sum + limitShareOf(bg), 0);
  // Enough was typed into the limit to be these very BGs: taken as already in it, unless told otherwise.
  const already =
    answer ?? Boolean(limit && amount > 0 && typedInLimit(limit, all) >= amount);
  const own = limitsOfBank(limits, gap);
  const options = [...own, ...limits.filter((row) => !own.includes(row))];
  const used = Number(limit?.bgUtilizedAmount || 0);
  const after = used + (already ? 0 : amount);
  const free =
    Number(limit?.sanctionedAmount || 0) +
    Number(limit?.temporaryLimit || 0) -
    Number(limit?.utilizedAmount || 0) -
    Number(limit?.reservedAmount || 0) -
    (already ? 0 : amount);
  const columns: ListColumn<Row>[] = [
    {
      header: "Count",
      mobile: "aside",
      cell: (bg) => (
        <Checkbox
          checked={!left.has(bg.id)}
          aria-label={`Count ${bg.bankBgNumber}`}
          onCheckedChange={(on) =>
            setLeft((now) => {
              const next = new Set(now);
              if (on) next.delete(bg.id);
              else next.add(bg.id);
              return next;
            })
          }
        />
      ),
    },
    { header: "BG number", mobile: "title", cell: (bg) => bg.bankBgNumber || "-" },
    { header: "Beneficiary", cell: (bg) => bg.beneficiaryName || "-" },
    { header: "Expiry", cell: (bg) => <DateText date={bg.currentExpiryDate} /> },
    {
      header: "Amount",
      align: "right",
      cell: (bg) => (
        <Amount
          value={limitShareOf(bg as unknown as BankGuarantee)}
          base={settings.baseCurrency}
        />
      ),
    },
  ];
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && !saving && onClose()}
      size="lg"
      title={`Count ${gap.bankName || "these"} BGs in a Limit`}
      submitting={saving}
      submitDisabled={!limit || !chosen.length}
      submitLabel={`Count ${chosen.length} ${bgWord(chosen.length)}`}
      onSubmit={async (event) => {
        event.preventDefault();
        setSaving(true);
        const done = await onCount({
          limitId,
          bgIds: chosen.map((bg) => bg.id),
          alreadyCounted: already,
        });
        setSaving(false);
        if (done) onClose();
      }}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4">
          <FormField id="bg-gap-limit" label="Bank limit" required wide>
            <Select
              value={limitId}
              onValueChange={(next) => {
                setLimitId(next);
                setAnswer(null);
              }}
            >
              <SelectTrigger
                id="bg-gap-limit"
                aria-required
                className="text-left [&>span]:truncate"
              >
                <SelectValue
                  placeholder={options.length ? "Choose" : "No limit added yet"}
                />
              </SelectTrigger>
              <SelectContent>
                {options.map((row) => (
                  <SelectItem key={row.id} value={row.id}>
                    {row.bankName} · {bgLabel(row.limitType)} ·{" "}
                    {money(Number(row.sanctionedAmount || 0))} sanctioned
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <div className="col-span-full flex min-h-[2.5rem] items-center justify-between gap-3 rounded-md border px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <Label htmlFor="bg-gap-already" className="text-sm font-normal">
                Already in BG used
              </Label>
              <InfoTip label="About “Already in BG used”">
                Turn this on when the used amount typed into the limit includes
                these BGs. They are linked to it, and the amount stays.
              </InfoTip>
            </div>
            <Switch
              id="bg-gap-already"
              checked={already}
              onCheckedChange={setAnswer}
            />
          </div>
        </div>
        {limit && (
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 rounded-md border bg-muted/30 px-3 py-2.5 sm:grid-cols-3">
            {[
              ["BG used now", money(used)],
              ["BG used after", money(after)],
              free < 0
                ? ["Over the limit by", money(-free)]
                : ["Available after", money(free)],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="text-sm font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        <DataList
          dense
          rows={gap.bgs as unknown as Row[]}
          columns={columns}
          maxHeightClassName="sm:max-h-72"
        />
        {saving && (
          <p role="status" className="flex items-center text-xs text-muted-foreground">
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            Counting…
          </p>
        )}
      </div>
    </FormDialog>
  );
}
