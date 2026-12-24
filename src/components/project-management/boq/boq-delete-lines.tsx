"use client";

/**
 * Deleting the BOQ lines ticked in the register. Lines an indent, a purchase order or a drawing names
 * are kept, and the question lists what goes before anything does.
 */

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { BoqRefusal } from "@/components/project-management/boq/boq-project";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { boqSlNo, type BoqRegisterRow } from "@/lib/project-management-boq-register";

/** How many lines the question names before "and 12 more". */
const NAMED = 6;

const lines = (count: number) => `${count.toLocaleString("en-IN")} ${count === 1 ? "line" : "lines"}`;

export function BoqDeleteLines({
  selected,
  notShown,
  inUse,
  onDelete,
}: {
  selected: BoqRegisterRow[];
  /** How many of them the filters hide. */
  notShown: number;
  /** Lines something else in the project points at. */
  inUse: ReadonlySet<string>;
  onDelete: (ids: string[]) => Promise<{ deleted: number; inUse: number; failed: number }>;
}) {
  const { toast } = useToast();
  const [isAsking, setIsAsking] = useState(false);
  const free = selected.filter((row) => !inUse.has(row.id));
  const kept = selected.length - free.length;

  const ask = () => {
    if (free.length) {
      setIsAsking(true);
      return;
    }
    const isOne = selected.length === 1;
    toast({
      title: isOne ? "This line is in use" : "These lines are in use",
      description: isOne
        ? "An indent, a purchase order or a drawing names it, so it cannot be deleted."
        : "Each one is named by an indent, a purchase order or a drawing, so none can be deleted.",
      variant: "destructive",
    });
  };

  const remove = async () => {
    try {
      const result = await onDelete(selected.map((row) => row.id));
      const keptText = result.inUse
        ? ` ${lines(result.inUse)} kept: an indent, a purchase order or a drawing names ${result.inUse === 1 ? "it" : "them"}.`
        : "";
      if (result.failed) {
        toast({
          title: `${lines(result.failed)} not deleted`,
          description: `${lines(result.deleted)} deleted; the rest are still ticked. Check your connection and try again.${keptText}`,
          variant: "destructive",
        });
        return;
      }
      toast({ title: `${lines(result.deleted)} deleted`, description: keptText.trim() || undefined });
    } catch (error) {
      if (!(error instanceof BoqRefusal)) console.error("Failed to delete BOQ lines:", error);
      toast({
        title: "Nothing was deleted",
        description:
          error instanceof BoqRefusal ? error.message : "Check your connection, then try again.",
        variant: "destructive",
      });
      // Keeps the question open for another try.
      throw error;
    }
  };

  return (
    <>
      <Button type="button" variant="destructive" size="sm" className="h-9" onClick={ask}>
        <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
        Delete
      </Button>
      <ConfirmDialog
        open={isAsking}
        onOpenChange={setIsAsking}
        title={`Delete ${lines(free.length)}?`}
        description={`${free.length === 1 ? "It is" : "They are"} removed for everybody and cannot be brought back.`}
        confirmLabel={`Delete ${lines(free.length)}`}
        destructive
        onConfirm={remove}
      >
        <div className="space-y-2 text-sm">
          <ul className="space-y-1 rounded-lg border border-border/60 bg-slate-50 px-3 py-2">
            {free.slice(0, NAMED).map((row) => {
              const serial = String(row.item["ERP SL NO"] ?? "").trim() || boqSlNo(row.item);
              const description = String(row.item.Description ?? "").trim() || "No description";
              return (
                <li key={row.id} className="truncate" title={description}>
                  {serial ? <b className="font-semibold tabular-nums">{serial}</b> : null} {description}
                </li>
              );
            })}
            {free.length > NAMED ? <li className="text-muted-foreground">and {lines(free.length - NAMED)} more</li> : null}
          </ul>
          {notShown ? (
            <p className="text-amber-800">
              {lines(notShown)} of those ticked {notShown === 1 ? "is" : "are"} hidden by the filters.
            </p>
          ) : null}
          {kept ? (
            <p className="text-muted-foreground">
              {lines(kept)} will be kept, because an indent, a purchase order or a drawing names{" "}
              {kept === 1 ? "it" : "them"}.
            </p>
          ) : null}
        </div>
      </ConfirmDialog>
    </>
  );
}
