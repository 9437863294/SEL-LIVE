"use client";

/**
 * Settings › BOQ: adding a column by hand, before any imported file has brought its heading in. It
 * joins the end of the list, unsaved like every other change there.
 */

import { useState } from "react";
import { Plus } from "lucide-react";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import {
  INVALID_CONTROL,
  SettingsField,
  focusSettingsField,
} from "@/components/project-management/settings-form-kit";
import { useGuardedClose } from "@/components/project-management/settings-unsaved";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  BOQ_COLUMN_KINDS,
  BOQ_COLUMN_LISTS,
  newBoqColumnProblem,
  type BoqColumnSetting,
} from "@/lib/project-management-boq-column-settings";
import type { BoqColumnConfig, BoqColumnDataType } from "@/lib/project-management-boq-columns";

const HEADING_ID = "new-boq-column-heading";

const BLANK: BoqColumnSetting = { label: "", dataType: "text", showInCosting: false, showInOperational: false };

export function BoqColumnDialog({
  columns,
  onAdd,
  onClose,
}: {
  /** The list as it is on screen: a heading can be in it once. */
  columns: readonly BoqColumnConfig[];
  onAdd: (key: string, setting: BoqColumnSetting) => void;
  onClose: () => void;
}) {
  const [heading, setHeading] = useState("");
  const [setting, setSetting] = useState<BoqColumnSetting>(BLANK);
  /** Set by the first try to add: a form nobody has filled in yet is not scolded. */
  const [isChecked, setIsChecked] = useState(false);

  const problem = newBoqColumnProblem(heading, columns);
  const error = isChecked || heading.trim() ? problem : "";
  const isDirty = Boolean(heading.trim() || setting.label.trim());
  useUnsavedGuard(isDirty);
  const { requestClose, question } = useGuardedClose({ isDirty, isSaving: false, onClose });

  const add = () => {
    setIsChecked(true);
    if (problem) focusSettingsField(HEADING_ID);
    else onAdd(heading.trim(), setting);
  };
  const addOnEnter = (event: { key: string }) => {
    if (event.key === "Enter") add();
  };

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) requestClose();
        }}
      >
        <DialogContent className={PM_DIALOG.content} minimisable={false}>
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle>Add a column</DialogTitle>
            <DialogDescription className="sr-only">For a heading that is not in the list yet.</DialogDescription>
          </DialogHeader>

          <div className={PM_DIALOG.body}>
            <SettingsField
              id={HEADING_ID}
              label="Heading in the Excel file"
              required
              info="Write it the way the file does, capitals and spaces included: the BOQ lines are stored under it. The headings of files already imported are found without this."
              error={error}
            >
              {(control) => (
                <Input
                  {...control}
                  autoFocus
                  autoComplete="off"
                  maxLength={200}
                  placeholder="For example: Drawing No"
                  value={heading}
                  className={error ? INVALID_CONTROL : undefined}
                  onChange={(event) => setHeading(event.target.value)}
                  onKeyDown={addOnEnter}
                />
              )}
            </SettingsField>
            <SettingsField id="new-boq-column-name" label="Name in the lists">
              {(control) => (
                <Input
                  {...control}
                  autoComplete="off"
                  maxLength={120}
                  placeholder={heading.trim() || "The heading itself"}
                  value={setting.label}
                  onChange={(event) => setSetting((current) => ({ ...current, label: event.target.value }))}
                  onKeyDown={addOnEnter}
                />
              )}
            </SettingsField>
            <SettingsField id="new-boq-column-kind" label="Kind of value">
              {(control) => (
                <Select
                  value={setting.dataType}
                  onValueChange={(dataType) =>
                    setSetting((current) => ({ ...current, dataType: dataType as BoqColumnDataType }))
                  }
                >
                  <SelectTrigger {...control} className="text-left">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {BOQ_COLUMN_KINDS.map(({ value, label }) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </SettingsField>
            <fieldset className="pt-1">
              <legend className="text-sm font-medium">Show it in</legend>
              <div className="mt-1 flex flex-wrap gap-x-6">
                {BOQ_COLUMN_LISTS.map(({ name, list }) => (
                  <label key={name} className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm sm:min-h-9">
                    <Checkbox
                      checked={setting[name]}
                      onCheckedChange={(checked) =>
                        setSetting((current) => ({ ...current, [name]: checked === true }))
                      }
                    />
                    {list}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>

          <DialogFooter className={PM_DIALOG.footer}>
            <Button type="button" variant="outline" onClick={requestClose}>
              Cancel
            </Button>
            <Button type="button" onClick={add}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              Add column
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {question}
    </>
  );
}
