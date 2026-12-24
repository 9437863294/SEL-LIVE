"use client";

/**
 * The boxes of one BOQ item added by hand: on the page, and in the window that changes an item
 * already on its list. Settings › Field Control says which boxes there are, what they are called
 * and which must be filled.
 */

import { useId, useState } from "react";
import { AlertCircle, AlertTriangle } from "lucide-react";
import { BoqTip } from "@/components/project-management/boq/boq-tip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatINR } from "@/lib/bill-tracking/money";
import {
  BOQ_ADD_KEYS,
  boqAddAmounts,
  checkBoqAddText,
  isBoqAddChanged,
  newBoqAddText,
  type BoqAddKey,
  type BoqAddLine,
  type BoqAddSetting,
  type BoqAddText,
  type BoqHeldLines,
} from "@/lib/project-management-boq-add";
import { YES_NO_OPTIONS } from "@/lib/project-management-boq-columns";
import { cn } from "@/lib/utils";

const PLACE_BOXES = ["subDivision", "site", "scope1", "scope2", "category1", "category2", "category3"] as const;
const ITEM_BOXES = BOQ_ADD_KEYS.filter((key) => !(PLACE_BOXES as readonly BoqAddKey[]).includes(key));

const DECIMALS: ReadonlySet<BoqAddKey> = new Set(["qty", "unitRate", "totalAmount", "budgetPrice", "fiPercentage"]);

const HELP: Partial<Record<BoqAddKey, string>> = {
  scope2: "Supply, Civil or Erection. The pages of those names list the items that carry the word here.",
  erpSlNo: "Tells one item from another when a BOQ file is imported.",
  boqSlNo: "The client’s serial. It can be used once within the same Scope 1 and Scope 2.",
  totalAmount: "Leave it blank to have it worked out.",
  fiPercentage: "Of the budget price, from 0 to 100. Type 5 for five per cent.",
  mdl: "Whether the item is on the Master Drawing List. Its drawing status is followed once it is.",
};

const NOTHING_LEFT: ReadonlySet<BoqAddKey> = new Set();

/** The typing, and what is wrong with it once a box has been left or the item has been tried. */
export function useBoqAddForm({
  start,
  setting,
  held,
  others,
}: {
  start: BoqAddText;
  setting: (key: BoqAddKey) => BoqAddSetting;
  held: BoqHeldLines;
  /** The other items on the list, whose serials are spoken for. */
  others: readonly BoqAddLine[];
}) {
  const prefix = useId();
  const [opened, setOpened] = useState(start);
  const [text, setText] = useState(start);
  const [left, setLeft] = useState(NOTHING_LEFT);
  /** Set by the first try to add: a form nobody has filled in yet is not scolded. */
  const [isTried, setIsTried] = useState(false);
  const { problems, notes, data } = checkBoqAddText({ text, setting, held, others });

  const idOf = (key: BoqAddKey) => `${prefix}-${key}`;
  const focus = (key: BoqAddKey) => document.getElementById(idOf(key))?.focus();

  return {
    text,
    setting,
    choices: held.choices,
    isChanged: isBoqAddChanged(opened, text),
    idOf,
    problemOf: (key: BoqAddKey) =>
      isTried || (left.has(key) && text[key].trim()) ? problems[key] : undefined,
    noteOf: (key: BoqAddKey) => (left.has(key) ? notes[key] : undefined),
    type: (key: BoqAddKey, value: string) => setText((current) => ({ ...current, [key]: value })),
    leave: (key: BoqAddKey) => setLeft((current) => (current.has(key) ? current : new Set(current).add(key))),
    /** The item as it will be stored; null, with the first wrong box focused, while something is wrong. */
    take: (): BoqAddLine["data"] | null => {
      const wrong = BOQ_ADD_KEYS.find((key) => problems[key]);
      if (!wrong) return data;
      setIsTried(true);
      focus(wrong);
      return null;
    },
    /** Ready for the next item, which belongs where this one did. */
    startNext: () => {
      const next = newBoqAddText(text);
      setOpened(next);
      setText(next);
      setLeft(NOTHING_LEFT);
      setIsTried(false);
      focus(setting("erpSlNo").visible ? "erpSlNo" : "boqSlNo");
    },
  };
}

type BoqAddForm = ReturnType<typeof useBoqAddForm>;

/** "QTY × Unit Rate", in the company's own names; empty while Settings hides the rate. */
const productOf = ({ setting }: BoqAddForm): string =>
  setting("unitRate").visible ? `${setting("qty").label} × ${setting("unitRate").label}` : "";

function Box({ boxKey: key, form }: { boxKey: BoqAddKey; form: BoqAddForm }) {
  const { visible, required, label } = form.setting(key);
  if (!visible) return null;

  const id = form.idOf(key);
  const problem = form.problemOf(key);
  const note = problem ? undefined : form.noteOf(key);
  const choices = form.choices[key];
  const help = HELP[key];
  const shared = {
    id,
    value: form.text[key],
    className: problem ? "border-rose-400" : undefined,
    "aria-required": required || undefined,
    "aria-invalid": problem ? true : undefined,
    "aria-describedby": problem || note ? `${id}-note` : undefined,
    onBlur: () => form.leave(key),
  };

  return (
    <div className={cn("min-w-0 space-y-1.5", key === "description" && "sm:col-span-2")}>
      <div className="flex min-h-5 min-w-0 items-center gap-1.5">
        <Label htmlFor={id} className="min-w-0 truncate leading-5" title={label}>
          {label}
          {required ? (
            <span className="ml-0.5 text-destructive" aria-hidden="true">
              *
            </span>
          ) : null}
        </Label>
        {help ? <BoqTip label={`About ${label}`}>{help}</BoqTip> : null}
      </div>

      {key === "mdl" ? (
        <Select value={form.text.mdl} onValueChange={(value) => form.type("mdl", value)}>
          <SelectTrigger id={id} className="text-left">
            <SelectValue placeholder="Choose" />
          </SelectTrigger>
          <SelectContent>
            {YES_NO_OPTIONS.map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : key === "description" ? (
        <Textarea {...shared} rows={2} onChange={(event) => form.type(key, event.target.value)} />
      ) : key === "startDate" || key === "endDate" ? (
        <Input
          {...shared}
          type="date"
          min={key === "endDate" ? form.text.startDate || undefined : undefined}
          max={key === "startDate" ? form.text.endDate || undefined : undefined}
          onChange={(event) => form.type(key, event.target.value)}
        />
      ) : (
        <Input
          {...shared}
          autoComplete="off"
          inputMode={DECIMALS.has(key) ? "decimal" : undefined}
          list={choices?.length ? `${id}-choices` : undefined}
          placeholder={key === "totalAmount" ? productOf(form) || undefined : undefined}
          onChange={(event) => form.type(key, event.target.value)}
        />
      )}
      {choices?.length ? (
        <datalist id={`${id}-choices`}>
          {choices.map((choice) => (
            <option key={choice} value={choice} />
          ))}
        </datalist>
      ) : null}

      {problem ? (
        <p id={`${id}-note`} className="flex items-start gap-1 text-xs text-rose-700">
          <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{problem}</span>
        </p>
      ) : note ? (
        <p id={`${id}-note`} className="flex items-start gap-1 text-xs text-amber-700">
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{note}</span>
        </p>
      ) : null}
      {key === "totalAmount" && note ? (
        <Button type="button" variant="outline" size="sm" onClick={() => form.type(key, "")}>
          Use {productOf(form)}
        </Button>
      ) : null}
    </div>
  );
}

const GRID = "grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4";

export function BoqAddFields({ form, placeHelp }: { form: BoqAddForm; placeHelp?: string }) {
  const { amount, isTyped, fiPrice, totalBudgetPrice } = boqAddAmounts(form.text);
  const [total, budget, share] = [form.setting("totalAmount"), form.setting("budgetPrice"), form.setting("fiPercentage")];
  const product = productOf(form);
  const figures = [
    { label: total.label, value: amount, from: isTyped || !product ? "as typed" : product },
    ...(budget.visible
      ? [{ label: "Total Budget Price", value: totalBudgetPrice, from: `${budget.label} × ${form.setting("qty").label}` }]
      : []),
    ...(budget.visible && share.visible
      ? [{ label: "F&I Price", value: fiPrice, from: `${budget.label} × ${share.label}` }]
      : []),
  ];

  return (
    <div className="space-y-5">
      {PLACE_BOXES.some((key) => form.setting(key).visible) ? (
        <fieldset className="min-w-0">
          <legend className="mb-3">
            <span className="flex items-center gap-1.5 text-[15px] font-semibold leading-snug">
              Where it belongs
              {placeHelp ? <BoqTip label="About where it belongs">{placeHelp}</BoqTip> : null}
            </span>
          </legend>
          <div className={GRID}>
            {PLACE_BOXES.map((key) => (
              <Box key={key} boxKey={key} form={form} />
            ))}
          </div>
        </fieldset>
      ) : null}

      <fieldset className="min-w-0">
        <legend className="mb-3 text-[15px] font-semibold leading-snug">The item</legend>
        <div className={GRID}>
          {ITEM_BOXES.map((key) => (
            <Box key={key} boxKey={key} form={form} />
          ))}
        </div>
      </fieldset>

      <dl className="flex flex-wrap gap-x-6 gap-y-2 rounded-lg bg-muted/40 px-3 py-2.5">
        {figures.map(({ label, value, from }) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">
              {label} ({from})
            </dt>
            <dd className="text-sm font-semibold tabular-nums">{formatINR(value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
