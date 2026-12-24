"use client";

import { useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { ListPlus, Plus } from "lucide-react";
import { BoqAddFields, useBoqAddForm } from "@/components/project-management/boq/boq-add-fields";
import { BoqAddList } from "@/components/project-management/boq/boq-add-list";
import { BoqRefusal } from "@/components/project-management/boq/boq-project";
import { useBoqAdd, type BoqAddTarget } from "@/components/project-management/boq/use-boq-add";
import { PmAccessDenied, PmLoadError, PmSelectProject } from "@/components/project-management/pm-page-states";
import { SettingsLeaveGuard } from "@/components/project-management/settings-unsaved";
import { useFieldControl } from "@/components/project-management/use-field-control";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import {
  boqSerialKey,
  newBoqAddText,
  type BoqAddKey,
  type BoqAddLine,
  type BoqAddSetting,
} from "@/lib/project-management-boq-add";

const items = (count: number) => `${count.toLocaleString("en-IN")} ${count === 1 ? "item" : "items"}`;

function AddSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading the BOQ">
      <div className="grid grid-cols-1 gap-4 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:grid-cols-2 sm:p-5 lg:grid-cols-4">
        {Array.from({ length: 12 }, (_, index) => (
          <div key={index} className="space-y-1.5">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-10 w-full" />
          </div>
        ))}
      </div>
      <Skeleton className="h-40 w-full rounded-2xl" />
    </div>
  );
}

function AddItems({
  target,
  setting,
  addLines,
}: {
  target: BoqAddTarget;
  setting: (key: BoqAddKey) => BoqAddSetting;
  addLines: ReturnType<typeof useBoqAdd>["addLines"];
}) {
  const { toast } = useToast();
  const [lines, setLines] = useState<BoqAddLine[]>([]);
  /** The serial added last, to say where it went. */
  const [lastAdded, setLastAdded] = useState("");
  const [failure, setFailure] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  /** Set at the press itself: a second press comes before the button is drawn disabled. */
  const running = useRef(false);
  const nextId = useRef(0);
  const { held } = target;
  const [blank] = useState(() => newBoqAddText());
  const form = useBoqAddForm({ start: blank, setting, held, others: lines });

  const addToList = (event: FormEvent) => {
    event.preventDefault();
    const data = form.take();
    if (!data) return;
    nextId.current += 1;
    setLines([...lines, { id: String(nextId.current), text: form.text, data }]);
    setLastAdded(String(data["BOQ SL No"]));
    form.startNext();
  };

  const save = async () => {
    const free = lines.filter((line) => !held.serials.has(boqSerialKey(line.data)));
    if (running.current || !free.length) return;
    running.current = true;
    setIsSaving(true);
    setFailure("");
    try {
      const { added, taken, failed, reason } = await addLines(free);
      setLines((current) => current.filter((line) => !added.has(line.id)));
      setLastAdded("");
      const problems = [
        taken
          ? `${items(taken)} left out: somebody else has added the same BOQ SL No meanwhile. Change or remove ${taken === 1 ? "it" : "them"} below.`
          : "",
        failed ? `${items(failed)} could not be saved. ${reason}` : "",
      ].filter(Boolean);
      setFailure(problems.join(" "));
      if (problems.length) {
        toast({
          title: added.size ? `${items(added.size)} added, not all` : "Nothing was added",
          description: "The items left are still on the list, with the reason above it.",
          variant: "destructive",
        });
      } else {
        toast({ title: `${items(added.size)} added to the BOQ` });
      }
    } catch (error) {
      if (!(error instanceof BoqRefusal)) console.error("Failed to add BOQ items:", error);
      const reason =
        error instanceof BoqRefusal ? error.message : "Nothing was saved. Check your connection, then save again.";
      setFailure(reason);
      toast({ title: "The items were not added", description: reason, variant: "destructive" });
    } finally {
      running.current = false;
      setIsSaving(false);
    }
  };

  return (
    <>
      <SettingsLeaveGuard when={lines.length > 0 || form.isChanged} />
      <form
        noValidate
        onSubmit={addToList}
        className="space-y-4 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5"
      >
        <BoqAddFields form={form} placeHelp="Kept for the next item you add, until you change it." />
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
          <Button type="submit">
            <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
            Add to list
          </Button>
          <p role="status" className="min-w-0 break-words text-sm text-muted-foreground">
            {lastAdded ? `${lastAdded} is on the list below. It goes into the BOQ when you save the list.` : ""}
          </p>
        </div>
      </form>
      <BoqAddList
        lines={lines}
        setting={setting}
        held={held}
        isSaving={isSaving}
        failure={failure}
        onChange={(line) => setLines((current) => current.map((entry) => (entry.id === line.id ? line : entry)))}
        onRemove={(id) => setLines((current) => current.filter((line) => line.id !== id))}
        onSave={() => void save()}
      />
    </>
  );
}

function AddBoqItems({ mappingId }: { mappingId: string }) {
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canAdd = can("Add Manual", "Project Management.BOQ");
  const { field, loading: isFormLoading } = useFieldControl("boqAdd");
  const { target, error, retry, isRetrying, addLines } = useBoqAdd({ mappingId, enabled: !isAuthLoading && canAdd });
  const back = useBackNavigation(`/project-management/boq?project=${encodeURIComponent(mappingId)}`, {
    fallbackLabel: "Back to BOQ",
  });

  // Total Amount is not in Field Control: it is worked out unless somebody types one.
  const setting = (key: BoqAddKey): BoqAddSetting =>
    key === "totalAmount" ? { visible: true, required: false, label: "Total Amount" } : field(key);

  return (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <PageHeader
        title="Add BOQ items"
        icon={ListPlus}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />
      {isAuthLoading ? (
        <AddSkeleton />
      ) : !canAdd ? (
        <PmAccessDenied what="add BOQ items by hand" />
      ) : !mappingId ? (
        <PmSelectProject what="add items to its BOQ" />
      ) : error ? (
        <PmLoadError message={error} onRetry={retry} retrying={isRetrying} />
      ) : !target || isFormLoading ? (
        <AddSkeleton />
      ) : (
        <AddItems target={target} setting={setting} addLines={addLines} />
      )}
    </main>
  );
}

export default function AddBoqItemsPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  // Another project starts again, with nothing typed for the one before it.
  return <AddBoqItems key={mappingId} mappingId={mappingId} />;
}
