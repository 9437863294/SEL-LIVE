"use client";

/**
 * The form parts the Project Management settings screens share: a field with its label, its
 * explanation and what is wrong with it, and a picker that can be searched — a plain list of every
 * project or every login is too long to scroll through on a phone.
 */

import { useState, type ReactNode } from "react";
import { AlertCircle, Check, ChevronsUpDown, X } from "lucide-react";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { personSubtitle, resolveDesignation, type PersonLike } from "@/lib/people-directory";
import { cn } from "@/lib/utils";

/* ── A field ───────────────────────────────────────────────────────────────────────────────── */

/** What a control must carry for its label, its error and its required mark to be read out. */
export interface SettingsControlProps {
  id: string;
  "aria-invalid"?: true;
  "aria-describedby"?: string;
  "aria-required"?: true;
}

/** A field with a problem has a red edge as well as its message. */
export const INVALID_CONTROL = "border-rose-500 focus-visible:ring-rose-500";

/** The (i) beside a label: a 36px target that takes no more room in the row than the icon. */
const TIP_TARGET = "hr-inline-action -m-2.5 h-9 w-9";

/**
 * One field: its label, an optional (i), the control, and underneath either what is wrong or a
 * short live note.
 *
 *   <SettingsField id="client-gstin" label="GSTIN" error={errors.gstin}>
 *     {(control) => <Input {...control} value={…} onChange={…} />}
 *   </SettingsField>
 */
export function SettingsField({
  id,
  label,
  required = false,
  info,
  error,
  note,
  className,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  info?: ReactNode;
  error?: string;
  /** Something worked out from what is typed ("365 days") — not an explanation, which is `info`. */
  note?: ReactNode;
  className?: string;
  children: (control: SettingsControlProps) => ReactNode;
}) {
  const messageId = `${id}-message`;
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <div className="flex min-w-0 items-center gap-2">
        <Label htmlFor={id} className="min-w-0 truncate py-0.5" title={label}>
          {label}
          {required ? (
            <span className="text-rose-600" aria-hidden="true">
              {" "}
              *
            </span>
          ) : null}
        </Label>
        {info ? (
          <InfoTip label={`About ${label}`} className={TIP_TARGET}>
            {info}
          </InfoTip>
        ) : null}
      </div>
      {children({
        id,
        ...(error ? { "aria-invalid": true as const } : {}),
        ...(error || note ? { "aria-describedby": messageId } : {}),
        ...(required ? { "aria-required": true as const } : {}),
      })}
      {error ? (
        <SettingsFieldError id={messageId}>{error}</SettingsFieldError>
      ) : note ? (
        <p id={messageId} className="text-xs text-muted-foreground">
          {note}
        </p>
      ) : null}
    </div>
  );
}

/** What is wrong, beside the thing it is about. */
export function SettingsFieldError({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} className="flex items-start gap-1.5 text-xs font-medium text-rose-700">
      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/**
 * Brings the first field with a problem into view and puts the cursor in it. Two frames, because the
 * step or the message beside the field may still have to be drawn.
 */
export function focusSettingsField(id: string): void {
  window.requestAnimationFrame(() =>
    window.requestAnimationFrame(() => {
      const control = document.getElementById(id);
      if (!control) return;
      control.scrollIntoView({ block: "center" });
      control.focus({ preventScroll: true });
    }),
  );
}

/* ── A picker that can be searched ─────────────────────────────────────────────────────────── */

export interface SettingsPickerOption {
  value: string;
  label: string;
  /** Extra words the search finds it by. */
  search?: string;
  /** Why it cannot be chosen; it stays in the list, so nobody hunts for it. */
  blocked?: string;
}

/** Past this many the list asks for a longer search instead of drawing hundreds of rows. */
const SHOWN = 100;

export function SettingsPicker({
  control,
  value,
  onChange,
  options,
  placeholder,
  searchLabel,
  clearLabel,
  valueLabel,
  disabled = false,
  invalid = false,
}: {
  /** From `SettingsField`: ties the picker to its label and its message. */
  control: SettingsControlProps;
  value: string;
  onChange: (value: string) => void;
  options: readonly SettingsPickerOption[];
  placeholder: string;
  /** "Search people". */
  searchLabel: string;
  /** Offers taking the choice away again, in these words: "Nobody yet". */
  clearLabel?: string;
  /** What to show for a value the list does not offer any more. */
  valueLabel?: string;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const chosen = value ? (options.find((option) => option.value === value)?.label ?? valueLabel ?? "") : "";
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  // Filtered here rather than by the list itself, which hides the group its "clear" row sits in.
  const found = options.filter((option) => {
    const haystack = `${option.label} ${option.search ?? ""}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });

  const pick = (next: string) => {
    onChange(next);
    setOpen(false);
    setQuery("");
  };

  return (
    // Modal, or the list cannot be scrolled inside a dialog: the dialog's scroll lock swallows it.
    <Popover
      modal
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          {...control}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          title={chosen || undefined}
          className={cn(
            "w-full min-w-0 justify-between px-3 font-normal",
            !chosen && "text-muted-foreground",
            invalid && INVALID_CONTROL,
          )}
        >
          <span className="min-w-0 flex-1 truncate text-left">{chosen || placeholder}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={12}
        className="w-[var(--radix-popover-trigger-width)] min-w-64 max-w-[calc(100vw-1.5rem)] p-0"
      >
        <Command shouldFilter={false} label={searchLabel}>
          <CommandInput placeholder={`${searchLabel}…`} value={query} onValueChange={setQuery} />
          <CommandList className="max-h-[min(300px,calc(var(--radix-popover-content-available-height)-3.5rem))]">
            <CommandEmpty>{query ? "Nothing matches." : "There is nothing to choose from."}</CommandEmpty>
            <CommandGroup>
              {clearLabel && value && !query ? (
                <CommandItem value="clear-this-choice" className="min-h-9" onSelect={() => pick("")}>
                  <X className="mr-2 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  {clearLabel}
                </CommandItem>
              ) : null}
              {found.slice(0, SHOWN).map((option) => (
                <CommandItem
                  key={option.value}
                  value={option.value}
                  disabled={Boolean(option.blocked)}
                  className="min-h-9"
                  onSelect={() => pick(option.value)}
                >
                  <Check
                    className={cn("mr-2 h-4 w-4 shrink-0", option.value === value ? "opacity-100" : "opacity-0")}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    {option.label}
                    {option.blocked ? <span className="block text-xs">{option.blocked}</span> : null}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
            {found.length > SHOWN ? (
              <p className="px-3 pb-2 text-xs text-muted-foreground">
                {(found.length - SHOWN).toLocaleString("en-IN")} more. Type to narrow the list.
              </p>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/* ── People ────────────────────────────────────────────────────────────────────────────────── */

/** A person as every picker names them: code · name · designation. */
export function personLine(person: PersonLike): string {
  const { employeeCode } = resolveDesignation(person);
  const name = person.name?.trim() || person.email?.trim() || "Unnamed person";
  const subtitle = personSubtitle(person);
  return [employeeCode, name, subtitle === name ? "" : subtitle].filter(Boolean).join(" · ");
}
