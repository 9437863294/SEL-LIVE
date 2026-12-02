"use client";

/**
 * Add towers' two bulk helpers: "Fill a series" (T-001 … T-050, numbered along the line with
 * Location Nos 1 … 50 when the project shows them, and with the same type, section or contractor on
 * all of them) and "Paste from Excel" (a block copied from a sheet, by heading or by column order).
 */

import { useMemo, useState } from "react";
import { ClipboardPaste, ListOrdered } from "lucide-react";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { InfoTip } from "@/components/shared/info-tip";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { cn } from "@/lib/utils";
import {
  MAX_SERIES,
  matchPastedHeadings,
  parsePastedGrid,
  seriesTowerNumbers,
  type TowerSeriesSpec,
} from "./add-towers-model";
import type { TowerFormColumn } from "./tower-form-fields";

/* ── Fill a series ──────────────────────────────────────────────────────────────────────────── */

export interface TowerSeriesResult {
  towerNos: string[];
  /** Location Nos, one per tower number, when the series numbers locations too. */
  locationNos?: string[];
  /** Built-in values to put on every tower of the series (type, section, contractor). */
  shared: Partial<Record<"towerType" | "section" | "contractor", string>>;
}

const SHARED_KEYS = ["towerType", "section", "contractor"] as const;

export function TowerSeriesDialog({
  open,
  onOpenChange,
  columns,
  existingTowerNos,
  existingLocationNos,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  columns: readonly TowerFormColumn[];
  /** Tower numbers already in the project or on the page, lower-cased. */
  existingTowerNos: ReadonlySet<string>;
  /** Location Nos already in the project or on the page, lower-cased. */
  existingLocationNos: ReadonlySet<string>;
  onAdd: (result: TowerSeriesResult) => void;
}) {
  const [prefix, setPrefix] = useState("T-");
  const [suffix, setSuffix] = useState("");
  const [start, setStart] = useState("1");
  const [count, setCount] = useState("10");
  const [step, setStep] = useState("1");
  const [digits, setDigits] = useState("3");
  const [skipExisting, setSkipExisting] = useState(true);
  const [shared, setShared] = useState<Record<string, string>>({});
  const locationColumn = columns.find((column) => column.builtIn === "locationNo");
  const [numberLocations, setNumberLocations] = useState(true);
  const [locationPrefix, setLocationPrefix] = useState("");
  const [locationStart, setLocationStart] = useState("1");
  const [locationStep, setLocationStep] = useState("1");
  const withLocations = Boolean(locationColumn) && numberLocations;

  const sharedColumns = columns.filter(
    (column): column is TowerFormColumn & { builtIn: (typeof SHARED_KEYS)[number] } =>
      Boolean(column.builtIn && (SHARED_KEYS as readonly string[]).includes(column.builtIn)),
  );

  const spec: TowerSeriesSpec = {
    prefix,
    suffix,
    start: Number(start) || 0,
    count: Number(count) || 0,
    step: Number(step) || 1,
    digits: Number(digits) || 0,
  };
  const numbers = useMemo(
    () => seriesTowerNumbers(spec),
    // The spec is rebuilt each render from these inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [prefix, suffix, start, count, step, digits],
  );
  const locationNumbers = useMemo(
    () =>
      seriesTowerNumbers({
        prefix: locationPrefix,
        suffix: "",
        start: Number(locationStart) || 0,
        count: Number(count) || 0,
        step: Number(locationStep) || 1,
        digits: 0,
      }),
    [locationPrefix, locationStart, locationStep, count],
  );
  // Each tower number travels with its Location No, so skipping one skips the pair.
  const pairs = numbers.map((towerNo, index) => ({
    towerNo,
    locationNo: withLocations ? locationNumbers[index] : undefined,
  }));
  const inUse = (pair: { towerNo: string; locationNo?: string }) =>
    existingTowerNos.has(pair.towerNo.toLowerCase()) ||
    Boolean(pair.locationNo && existingLocationNos.has(pair.locationNo.toLowerCase()));
  const clashes = pairs.filter(inUse);
  const toAddPairs = skipExisting ? pairs.filter((pair) => !inUse(pair)) : pairs;
  const toAdd = toAddPairs.map((pair) => pair.towerNo);
  const countInvalid = !(Number(count) >= 1 && Number(count) <= MAX_SERIES);

  const pairLabel = (pair: { towerNo: string; locationNo?: string }) =>
    pair.locationNo ? `${pair.locationNo} · ${pair.towerNo}` : pair.towerNo;
  const preview =
    toAddPairs.length > 3
      ? `${toAddPairs.slice(0, 2).map(pairLabel).join(", ")} … ${pairLabel(toAddPairs[toAddPairs.length - 1])}`
      : toAddPairs.map(pairLabel).join(", ");

  const handleAdd = () => {
    const values: TowerSeriesResult["shared"] = {};
    for (const column of sharedColumns) {
      const value = shared[column.builtIn]?.trim();
      if (value) values[column.builtIn] = value;
    }
    onAdd({
      towerNos: toAdd,
      ...(withLocations ? { locationNos: toAddPairs.map((pair) => pair.locationNo ?? "") } : {}),
      shared: values,
    });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={PM_DIALOG.content}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle>Fill a series</DialogTitle>
          <DialogDescription className="sr-only">Add numbered towers in one go.</DialogDescription>
        </DialogHeader>
        <div className={PM_DIALOG.body}>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="series-prefix">Prefix</Label>
              <Input id="series-prefix" value={prefix} maxLength={20} onChange={(event) => setPrefix(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="series-suffix">Suffix</Label>
              <Input id="series-suffix" value={suffix} maxLength={20} placeholder="e.g. /A" onChange={(event) => setSuffix(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="series-start">Start at</Label>
              <Input id="series-start" inputMode="numeric" value={start} onChange={(event) => setStart(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="series-count">How many</Label>
              <Input
                id="series-count"
                inputMode="numeric"
                value={count}
                aria-invalid={countInvalid || undefined}
                className={cn(countInvalid && "border-destructive")}
                onChange={(event) => setCount(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="series-step">Step</Label>
              <Input id="series-step" inputMode="numeric" value={step} onChange={(event) => setStep(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <Label htmlFor="series-digits">Digits</Label>
                <InfoTip label="About digits">
                  Pads the number with zeros: 3 digits gives T-001, T-002 … T-099, T-100. Use 0 for no padding.
                </InfoTip>
              </div>
              <Input id="series-digits" inputMode="numeric" value={digits} onChange={(event) => setDigits(event.target.value)} />
            </div>
          </div>

          {locationColumn ? (
            <div className="space-y-3 rounded-lg border p-3">
              <label className="flex items-center gap-2 text-sm font-semibold">
                <Checkbox
                  checked={numberLocations}
                  onCheckedChange={(checked) => setNumberLocations(checked === true)}
                />
                Number the {locationColumn.label} too
                <InfoTip label={`About numbering the ${locationColumn.label}`}>
                  Gives each tower of the series its place on the line: 1, 2, 3 … beside T-001, T-002,
                  T-003. A prefix such as AP- gives AP-1, AP-2. A number already used by another tower
                  is skipped with its tower, or flagged.
                </InfoTip>
              </label>
              {numberLocations ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor="series-location-prefix">Prefix</Label>
                    <Input
                      id="series-location-prefix"
                      value={locationPrefix}
                      maxLength={10}
                      placeholder="none"
                      onChange={(event) => setLocationPrefix(event.target.value)}
                    />
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor="series-location-start">Start at</Label>
                    <Input
                      id="series-location-start"
                      inputMode="numeric"
                      value={locationStart}
                      onChange={(event) => setLocationStart(event.target.value)}
                    />
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor="series-location-step">Step</Label>
                    <Input
                      id="series-location-step"
                      inputMode="numeric"
                      value={locationStep}
                      onChange={(event) => setLocationStep(event.target.value)}
                    />
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {sharedColumns.length ? (
            <div className="space-y-2 rounded-lg border p-3">
              <p className="text-sm font-semibold">Same on every tower</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {sharedColumns.map((column) => (
                  <div key={column.key} className="min-w-0 space-y-1.5">
                    <Label htmlFor={`series-${column.key}`}>{column.label}</Label>
                    <Input
                      id={`series-${column.key}`}
                      value={shared[column.builtIn] ?? ""}
                      maxLength={120}
                      onChange={(event) =>
                        setShared((current) => ({ ...current, [column.builtIn]: event.target.value }))
                      }
                    />
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={skipExisting} onCheckedChange={(checked) => setSkipExisting(checked === true)} />
            Skip numbers already in this project or on this page
          </label>

          <div className="rounded-lg bg-muted/30 p-3 text-sm">
            {countInvalid ? (
              <span className="text-destructive">Choose between 1 and {MAX_SERIES} towers.</span>
            ) : toAdd.length ? (
              <>
                <span className="font-semibold">{toAdd.length} towers:</span> <span className="break-words">{preview}</span>
                {clashes.length ? (
                  <span className="block text-xs text-muted-foreground">
                    {clashes.length} {skipExisting ? "skipped" : "will be flagged"} — already in use.
                  </span>
                ) : null}
              </>
            ) : (
              <span className="text-muted-foreground">Every number in this series is already in use.</span>
            )}
          </div>
        </div>
        <DialogFooter className={PM_DIALOG.footer}>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={handleAdd} disabled={countInvalid || !toAdd.length}>
            <ListOrdered className="mr-2 h-4 w-4" />
            Add {toAdd.length} row{toAdd.length === 1 ? "" : "s"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ── Paste from Excel ───────────────────────────────────────────────────────────────────────── */

export function TowerPasteDialog({
  open,
  onOpenChange,
  columns,
  onPaste,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  columns: readonly TowerFormColumn[];
  onPaste: (grid: string[][], headings: "yes" | "no") => void;
}) {
  const [text, setText] = useState("");
  const [headingsOverride, setHeadingsOverride] = useState<boolean | null>(null);

  const grid = useMemo(() => (text.trim() ? parsePastedGrid(text) : []), [text]);
  const detected = useMemo(
    () => (grid.length ? matchPastedHeadings(grid[0], columns) : null),
    [grid, columns],
  );
  const hasHeadings = headingsOverride ?? Boolean(detected);
  const dataRows = grid.slice(hasHeadings ? 1 : 0).filter((row) => row.some((cell) => cell.trim())).length;
  const recognised = hasHeadings && detected ? detected.filter(Boolean).map((column) => column!.label) : [];

  const close = (next: boolean) => {
    if (!next) {
      setText("");
      setHeadingsOverride(null);
    }
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className={PM_DIALOG.contentWide}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle className="flex items-center gap-1.5">
            Paste from Excel
            <InfoTip label="About pasting">
              Copy the rows in Excel or Google Sheets and paste them here. With a heading row, columns are matched
              by name; without one they are read in this order: {columns.map((column) => column.label).join(", ")}.
              You can also paste straight into the table — the block fills from the cell you paste into.
            </InfoTip>
          </DialogTitle>
          <DialogDescription className="sr-only">Paste rows copied from a spreadsheet.</DialogDescription>
        </DialogHeader>
        <div className={PM_DIALOG.body}>
          <Textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={9}
            className="font-mono text-xs"
            placeholder={columns.map((column) => column.label).join("\t")}
            aria-label="Rows to paste"
          />
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={hasHeadings}
              onCheckedChange={(checked) => setHeadingsOverride(checked === true)}
              disabled={!grid.length}
            />
            First line is column headings
          </label>
          {grid.length ? (
            <p className="text-sm">
              <span className="font-semibold">{dataRows}</span> row{dataRows === 1 ? "" : "s"} to add
              {hasHeadings
                ? recognised.length
                  ? ` · columns matched: ${recognised.join(", ")}`
                  : " · no heading matched a column — untick headings to read by order"
                : ` · read in column order, starting with ${columns[0]?.label ?? "Tower No"}`}
            </p>
          ) : null}
        </div>
        <DialogFooter className={PM_DIALOG.footer}>
          <Button variant="outline" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              onPaste(grid, hasHeadings ? "yes" : "no");
              close(false);
            }}
            disabled={!dataRows || (hasHeadings && !recognised.length)}
          >
            <ClipboardPaste className="mr-2 h-4 w-4" />
            Add {dataRows} row{dataRows === 1 ? "" : "s"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
