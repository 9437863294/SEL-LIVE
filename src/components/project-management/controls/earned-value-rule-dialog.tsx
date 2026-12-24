"use client";

/**
 * One rule for some items: which of the BOQ's supply lines it is for, and what they earn at each
 * stage. Nothing is stored from here — the page keeps the rule with its other changes until those
 * are saved.
 */

import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { SharesList } from "@/components/project-management/controls/earned-value-shares";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import {
  SettingsField,
  SettingsFieldError,
  SettingsPicker,
  focusSettingsField,
} from "@/components/project-management/settings-form-kit";
import { useGuardedClose } from "@/components/project-management/settings-unsaved";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { BoqGroup } from "@/lib/project-control-boq-groups";
import type { SupplyEarningOverride, SupplyEarningRule } from "@/lib/project-control-settings";
import {
  linesNamed,
  overrideForm,
  readOverride,
  sharesForm,
  sharesProblems,
  supplyCategories,
  supplyScopes,
  type OverrideForm,
} from "@/lib/project-control-settings-form";
import { cn } from "@/lib/utils";

const FIELD = "earned-value-rule";
const NAMED_MESSAGE = `${FIELD}-named`;

const isSameForm = (a: OverrideForm, b: OverrideForm): boolean => JSON.stringify(a) === JSON.stringify(b);

const asOptions = (names: readonly string[]) => names.map((name) => ({ value: name, label: name }));

export function EarningRuleDialog({
  open,
  override,
  others,
  usual,
  groups,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  /** The rule being changed; `null` for a new one. */
  override: SupplyEarningOverride | null;
  others: readonly SupplyEarningOverride[];
  /** What every other line earns, where a new rule starts from. */
  usual: SupplyEarningRule;
  groups: readonly BoqGroup[];
  onOpenChange: (open: boolean) => void;
  onDone: (override: SupplyEarningOverride) => void;
}) {
  const [opened, setOpened] = useState<OverrideForm>(() => overrideForm({ rule: usual }));
  const [form, setForm] = useState(opened);
  /** Done was pressed: from here on what is missing is said, and not only what is wrong. */
  const [isChecked, setIsChecked] = useState(false);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      const start = overrideForm(override ?? { rule: usual });
      setOpened(start);
      setForm(start);
      setIsChecked(false);
    }
  }

  const { override: rule, problems } = readOverride(form, others);
  const isNamed = Boolean(form.scope2 || form.category1);
  const named = isNamed || isChecked ? problems.named : undefined;
  const lines = linesNamed(groups, form);
  const canStartAgain =
    Object.keys(sharesProblems(usual)).length === 0 &&
    JSON.stringify(form.shares) !== JSON.stringify(sharesForm(usual));

  const change = (next: Partial<OverrideForm>) => setForm((state) => ({ ...state, ...next }));
  const { requestClose, question } = useGuardedClose({
    isDirty: !isSameForm(form, opened),
    isSaving: false,
    onClose: () => onOpenChange(false),
  });

  const done = () => {
    const [problem] = problems.named ? ["scope"] : Object.keys(problems);
    if (problem) {
      setIsChecked(true);
      focusSettingsField(`${FIELD}-${problem}`);
      return;
    }
    onDone(rule);
    onOpenChange(false);
  };

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) requestClose();
        }}
      >
        <DialogContent className={cn(PM_DIALOG.contentTall, "sm:max-w-2xl")} minimisable={false}>
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle>{override ? "Change this rule" : "A rule for some items"}</DialogTitle>
            <DialogDescription>
              Supply lines with this scope and category earn by these shares, and not by the project’s own.
            </DialogDescription>
          </DialogHeader>

          <div className={cn(PM_DIALOG.bodyScroll, "sm:pb-1")}>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <SettingsField id={`${FIELD}-scope`} label="Scope">
                {(control) => (
                  <SettingsPicker
                    control={{
                      ...control,
                      ...(named ? { "aria-invalid": true as const, "aria-describedby": NAMED_MESSAGE } : {}),
                    }}
                    value={form.scope2}
                    valueLabel={form.scope2}
                    onChange={(scope2) => change({ scope2 })}
                    options={asOptions(supplyScopes(groups))}
                    placeholder="Any scope"
                    clearLabel="Any scope"
                    searchLabel="Search scopes"
                    invalid={Boolean(named)}
                  />
                )}
              </SettingsField>
              <SettingsField id={`${FIELD}-category`} label="Category">
                {(control) => (
                  <SettingsPicker
                    control={{
                      ...control,
                      ...(named ? { "aria-invalid": true as const, "aria-describedby": NAMED_MESSAGE } : {}),
                    }}
                    value={form.category1}
                    valueLabel={form.category1}
                    onChange={(category1) => change({ category1 })}
                    options={asOptions(supplyCategories(groups, form.scope2))}
                    placeholder="Any category"
                    clearLabel="Any category"
                    searchLabel="Search categories"
                    invalid={Boolean(named)}
                  />
                )}
              </SettingsField>
            </div>
            {named ? (
              <SettingsFieldError id={NAMED_MESSAGE}>{named}</SettingsFieldError>
            ) : isNamed ? (
              <p role="status" className={cn("text-xs font-medium", lines ? "text-muted-foreground" : "text-amber-700")}>
                {lines
                  ? `${lines.toLocaleString("en-IN")} supply ${lines === 1 ? "line" : "lines"} in the BOQ.`
                  : "No supply line in the BOQ has these, so the rule would do nothing."}
              </p>
            ) : null}

            <div className="border-t border-border/60 pt-3">
              <SharesList id={FIELD} shares={form.shares} onChange={(shares) => change({ shares })} />
              {canStartAgain ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="mt-1 min-h-9"
                  onClick={() => change({ shares: sharesForm(usual) })}
                >
                  <RotateCcw className="mr-2 h-3.5 w-3.5" aria-hidden="true" />
                  Start again from the project’s shares
                </Button>
              ) : null}
            </div>
          </div>

          <DialogFooter className={PM_DIALOG.footer}>
            <Button type="button" variant="outline" onClick={requestClose}>
              Cancel
            </Button>
            <Button type="button" onClick={done}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {question}
    </>
  );
}
