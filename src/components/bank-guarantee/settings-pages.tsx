"use client";

/** How the module works: approval, documents, lists and reminders. Field and Data Control are in settings-control.tsx. */

import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { BGNotice, FormField } from "@/components/bank-guarantee/bg-kit";
import { Choice, Line } from "@/components/bank-guarantee/settings-control";
import {
  Block,
  ListEditor,
  PeopleField,
  SettingsPage,
  SwitchRow,
  useBGDraft,
} from "@/components/bank-guarantee/settings-parts";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { bgLabel } from "@/lib/bank-guarantee";
import {
  BG_DOCUMENT_STEPS,
  BG_WAITING,
  nobody,
  stagesProblem,
  type BGApprovalStage,
  type BGDocumentStep,
  type BGWaiting,
} from "@/lib/bank-guarantee-config";

/* ── approval ───────────────────────────────────────────────────────────────────────────────── */

const APPROVAL = [
  "approvalRequired",
  "allowSelfApproval",
  "approvalStages",
  "extensionApprovers",
  "cancellationApprovers",
] as const;
export function ApprovalSettings() {
  const { draft, dirty, change } = useBGDraft(APPROVAL);
  const stages = draft.approvalStages;
  return (
    <SettingsPage
      title="Approval"
      draft={draft}
      dirty={dirty}
      problem={draft.approvalRequired ? stagesProblem(stages) : null}
    >
      <Block title="Is approval needed?">
        <SwitchRow
          id="bg-approval"
          label="Require approval"
          tip="Covers new requests, extensions and cancellations."
          checked={draft.approvalRequired}
          onChange={(approvalRequired) => change({ approvalRequired })}
        />
        {draft.approvalRequired ? (
          <SwitchRow
            id="bg-self"
            label="People may approve their own requests"
            checked={draft.allowSelfApproval}
            onChange={(allowSelfApproval) => change({ allowSelfApproval })}
          />
        ) : (
          <BGNotice>
            With approval off, BGs can be added straight to the register and a
            submitted request can be issued at once. Requests already waiting
            stay on Pending Approvals. What is set below is kept for when it is
            turned on again.
          </BGNotice>
        )}
      </Block>
      <Block
        title="Stages of a request"
        tip="A request goes through these in order. One already sent keeps the stages it was sent with."
      >
        <StageEditor
          stages={stages}
          exceptions="Also for foreign currency, or a BG without margin"
          onChange={(approvalStages) => change({ approvalStages })}
        />
      </Block>
      <Block title="Extensions">
        <PeopleField
          lead="Approved by"
          title="Who approves extensions"
          value={draft.extensionApprovers}
          nobodyText="Anyone with the Approve right on Extension & Amendment"
          onChange={(extensionApprovers) => change({ extensionApprovers })}
        />
      </Block>
      <Block title="Cancellations">
        <PeopleField
          lead="Approved by"
          title="Who approves cancellations"
          value={draft.cancellationApprovers}
          nobodyText="Anyone with the Approve right on Cancellation & Release"
          onChange={(cancellationApprovers) =>
            change({ cancellationApprovers })
          }
        />
      </Block>
    </SettingsPage>
  );
}

/** The stages in order: each with its name, its amounts and its people. */
export function StageEditor({
  stages,
  exceptions,
  onChange,
}: {
  stages: BGApprovalStage[];
  /** What comes to a stage whatever its amount, in words. */
  exceptions: string;
  onChange: (stages: BGApprovalStage[]) => void;
}) {
  const setStage = (index: number, changes: Partial<BGApprovalStage>) =>
    onChange(
      stages.map((stage, at) =>
        at === index ? { ...stage, ...changes } : stage,
      ),
    );
  const move = (index: number, by: -1 | 1) => {
    const next = [...stages];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    onChange(next);
  };
  return (
    <>
      <ol className="space-y-3">
        {stages.map((stage, index) => (
          <li key={stage.id}>
            <Card className="shadow-none">
              <CardContent className="space-y-3 p-3 sm:p-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
                  <FormField
                    id={`bg-stage-${stage.id}`}
                    label={`Stage ${index + 1}`}
                    required
                  >
                    <Input
                      id={`bg-stage-${stage.id}`}
                      value={stage.name}
                      onChange={(event) =>
                        setStage(index, { name: event.target.value })
                      }
                    />
                  </FormField>
                  <FormField
                    id={`bg-above-${stage.id}`}
                    label="For amounts above"
                  >
                    <Input
                      id={`bg-above-${stage.id}`}
                      type="number"
                      min="0"
                      placeholder="Any"
                      value={stage.aboveAmount || ""}
                      onChange={(event) =>
                        setStage(index, {
                          aboveAmount: Number(event.target.value) || 0,
                        })
                      }
                    />
                  </FormField>
                  <FormField id={`bg-upto-${stage.id}`} label="Up to">
                    <Input
                      id={`bg-upto-${stage.id}`}
                      type="number"
                      min="0"
                      placeholder="No limit"
                      value={stage.uptoAmount ?? ""}
                      onChange={(event) =>
                        setStage(index, {
                          uptoAmount: Number(event.target.value) || null,
                        })
                      }
                    />
                  </FormField>
                  <div className="flex justify-end gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Move ${stage.name} up`}
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUp className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Move ${stage.name} down`}
                      disabled={index === stages.length - 1}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDown className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${stage.name}`}
                      onClick={() =>
                        onChange(stages.filter((_, at) => at !== index))
                      }
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                <PeopleField
                  lead="Approved by"
                  title={`Who approves at ${stage.name}`}
                  value={stage.approvers}
                  nobodyText="Anyone with the Approve right"
                  onChange={(approvers) => setStage(index, { approvers })}
                />
                <SwitchRow
                  id={`bg-exception-${stage.id}`}
                  label={exceptions}
                  tip="Such a request comes to this stage whatever its amount."
                  checked={stage.alsoForExceptions}
                  onChange={(alsoForExceptions) =>
                    setStage(index, { alsoForExceptions })
                  }
                />
              </CardContent>
            </Card>
          </li>
        ))}
      </ol>
      <Button
        type="button"
        variant="outline"
        onClick={() =>
          onChange([
              ...stages,
              {
                id: `stage-${Date.now().toString(36)}`,
                name: "",
                approvers: nobody(),
                aboveAmount: 0,
                uptoAmount: null,
                alsoForExceptions: false,
              },
            ])
        }
      >
        <Plus className="mr-2 h-4 w-4" />
        Add Stage
      </Button>
    </>
  );
}

/* ── documents and lists ────────────────────────────────────────────────────────────────────── */

const written = (text: string) => text;
const DOCUMENTS = [
  "documentCheck",
  ...BG_DOCUMENT_STEPS.map(([key]) => key),
  "documentTypes",
] as const;
export function DocumentSettings() {
  const { draft, dirty, change } = useBGDraft(DOCUMENTS);
  return (
    <SettingsPage title="Documents" draft={draft} dirty={dirty}>
      <Block title="When a document is missing">
        <Line
          label="At the end of an extension, a claim or a cancellation"
          tip="Off asks for none. Warn shows what is missing, lets the step end, and records it. Stop holds the step until every document is added."
        >
          <Choice
            label="When a document is missing"
            value={draft.documentCheck}
            options={[
              ["off", "Off"],
              ["warn", "Warn"],
              ["stop", "Stop"],
            ]}
            onChange={(documentCheck) => change({ documentCheck })}
          />
        </Line>
      </Block>
      {BG_DOCUMENT_STEPS.map(([key, label]) => (
        <Block
          key={key}
          title={label}
          tip={
            key === "mandatoryRequestDocuments"
              ? "Asked for only while approval is on, because it is the approvers who read them."
              : key === "mandatoryIssuanceDocuments"
                ? "“Approved BG request” is not asked of a request that needed no approval."
                : key === "mandatoryExtensionDocuments"
                  ? "“Extension approval note” is not asked of an extension that needed no approval. Leave the list empty to ask for none."
                  : "Leave the list empty to ask for none."
          }
        >
          <ListEditor
            name={label}
            value={draft[key]}
            read={written}
            placeholder="Name of the document"
            onChange={(value) =>
              change({ [key]: value } as Partial<
                Record<BGDocumentStep, string[]>
              >)
            }
          />
        </Block>
      ))}
      <Block
        title="Other document types"
        tip="Offered when a document is added, besides the ones above."
      >
        <ListEditor
          name="Other document types"
          value={draft.documentTypes}
          read={written}
          placeholder="Name of the document"
          onChange={(documentTypes) => change({ documentTypes })}
        />
      </Block>
    </SettingsPage>
  );
}

const LISTS = ["purposes", "currencies", "holders"] as const;
export function ListSettings() {
  const { draft, dirty, change } = useBGDraft(LISTS);
  return (
    <SettingsPage
      title="Lists"
      draft={draft}
      dirty={dirty}
      problem={
        LISTS.some((key) => !draft[key].length)
          ? "Each list needs at least one entry."
          : null
      }
    >
      <Block
        title="Purposes"
        tip="One taken out stays on the BGs that already have it."
      >
        <ListEditor
          name="Purposes"
          value={draft.purposes}
          show={bgLabel}
          read={(text) => text.toUpperCase().replace(/\s+/g, "_")}
          placeholder="Such as Mobilisation Advance"
          onChange={(purposes) => change({ purposes })}
        />
      </Block>
      <Block title="Currencies">
        <ListEditor
          name="Currencies"
          value={draft.currencies}
          read={(text) =>
            /^[a-z]{3}$/i.test(text) ? text.toUpperCase() : null
          }
          placeholder="Three letters, such as USD"
          onChange={(currencies) => change({ currencies })}
        />
      </Block>
      <Block
        title="Who can hold an original BG"
        tip="Offered as From, To and Now With when an original moves. “Bank” and “Beneficiary” mean themselves."
      >
        <ListEditor
          name="Who can hold an original BG"
          value={draft.holders}
          read={written}
          placeholder="Such as Head office"
          onChange={(holders) => change({ holders })}
        />
      </Block>
    </SettingsPage>
  );
}

/* ── reminders ──────────────────────────────────────────────────────────────────────────────── */

const REMINDERS = ["expiryAlertDays", "claimAlertDays", "reminders"] as const;
const days = (text: string) => (/^\d{1,4}$/.test(text) ? Number(text) : null);
const furthestFirst = (list: number[]) => [...list].sort((a, b) => b - a);
const inWords = (value: number) => (value === 1 ? "1 day" : `${value} days`);
export function ReminderSettings() {
  const { draft, dirty, change } = useBGDraft(REMINDERS);
  const { reminders } = draft;
  const set = (changes: Partial<typeof reminders>) =>
    change({ reminders: { ...reminders, ...changes } });
  return (
    <SettingsPage title="Reminders" draft={draft} dirty={dirty}>
      <Block
        title="Daily reminders"
        tip="Sent once a day to the bell and to phones that allow it. Each step is told once."
      >
        <SwitchRow
          id="bg-reminders"
          label="Send reminders"
          checked={reminders.enabled}
          onChange={(enabled) => set({ enabled })}
        />
        <PeopleField
          lead="Tell"
          title="Who is told about expiry and claim dates"
          value={reminders.tell}
          nobodyText="Nobody yet, so no expiry reminder is sent"
          onChange={(tell) => set({ tell })}
        />
      </Block>
      <Block title="Days before a BG expires">
        <ListEditor
          name="Days before a BG expires"
          value={draft.expiryAlertDays}
          read={days}
          show={inWords}
          placeholder="Days"
          onChange={(list) => change({ expiryAlertDays: furthestFirst(list) })}
        />
      </Block>
      <Block title="Days before its claim period ends">
        <ListEditor
          name="Days before its claim period ends"
          value={draft.claimAlertDays}
          read={days}
          show={inWords}
          placeholder="Days"
          onChange={(list) => change({ claimAlertDays: furthestFirst(list) })}
        />
      </Block>
      <Block
        title="When something waits too long"
        tip="The people it waits on are told, along with whoever is named here."
      >
        {reminders.escalations.map((rule, index) => {
          const setRule = (changes: Partial<typeof rule>) =>
            set({
              escalations: reminders.escalations.map((entry, at) =>
                at === index ? { ...entry, ...changes } : entry,
              ),
            });
          return (
            <div key={index} className="space-y-3 rounded-md border p-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] sm:items-end">
                <FormField id={`bg-wait-${index}`} label="What waits">
                  <Select
                    value={rule.waiting}
                    onValueChange={(waiting) =>
                      setRule({ waiting: waiting as BGWaiting })
                    }
                  >
                    <SelectTrigger id={`bg-wait-${index}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(BG_WAITING).map(([value, label]) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormField>
                <FormField id={`bg-after-${index}`} label="After (days)">
                  <Input
                    id={`bg-after-${index}`}
                    type="number"
                    min="1"
                    value={rule.afterDays}
                    onChange={(event) =>
                      setRule({
                        afterDays: Math.max(1, Number(event.target.value)),
                      })
                    }
                  />
                </FormField>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Remove this rule"
                  onClick={() =>
                    set({
                      escalations: reminders.escalations.filter(
                        (_, at) => at !== index,
                      ),
                    })
                  }
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
              <PeopleField
                lead="Tell"
                title="Who is told"
                value={rule.tell}
                nobodyText="Only the people it waits on"
                onChange={(tell) => setRule({ tell })}
              />
            </div>
          );
        })}
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            set({
              escalations: [
                ...reminders.escalations,
                { waiting: "APPROVAL", afterDays: 5, tell: nobody() },
              ],
            })
          }
        >
          <Plus className="mr-2 h-4 w-4" />
          Add Rule
        </Button>
      </Block>
    </SettingsPage>
  );
}
