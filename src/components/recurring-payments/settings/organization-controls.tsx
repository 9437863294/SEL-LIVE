'use client';

/** Settings › Organisation controls: the checks a bill must pass, and what may be done to a finished payment. */

import { useState } from 'react';
import { Building2, FileText, WalletCards } from 'lucide-react';
import { SettingsColumns, SettingsSection, SwitchRow } from '@/components/settings/settings-ui';
import { Input } from '@/components/ui/input';
import { useAuthorization } from '@/hooks/useAuthorization';
import { RpField, RpSettingsPage, SaveActions, UnsavedBadge } from './settings-frame';
import { useSettingsGroup } from './use-settings-group';

/** Why a typed number cannot be used, or null. A cleared box is a problem, never a 0. */
function numberProblem(text: string, min: number, max: number, whole = false): string | null {
  const value = Number(text);
  const fits = text.trim() !== '' && Number.isFinite(value) && value >= min && value <= max && (!whole || Number.isInteger(value));
  return fits ? null : `Enter a ${whole ? 'whole ' : ''}number from ${min} to ${max}.`;
}

export function OrganizationControls({ organizationId }: { organizationId: string }) {
  const { can } = useAuthorization();
  const canEdit = can('Edit', 'Recurring Payments.Settings');
  const { saved, value, update, reset, save, dirty, loading, failed, saving } = useSettingsGroup(organizationId, 'controls');
  const [varianceText, setVarianceText] = useState<string | null>(null);
  const [periodText, setPeriodText] = useState<string | null>(null);

  const variance = varianceText ?? String(saved.varianceWarningPercent);
  const period = periodText ?? String(saved.billingPeriodAdjustmentDays);
  // Only what was typed is judged: an older stored value must not hold back the other settings.
  const varianceProblem = varianceText === null ? null : numberProblem(variance, 1, 1000);
  const periodProblem = periodText === null ? null : numberProblem(period, 0, 31, true);
  const blocked = failed || Boolean(varianceProblem || periodProblem);
  const changed = dirty || varianceText !== null || periodText !== null;

  const undo = () => {
    reset();
    setVarianceText(null);
    setPeriodText(null);
  };
  const submit = async () => {
    const next = {
      ...value,
      varianceWarningPercent: varianceText === null ? saved.varianceWarningPercent : Number(varianceText),
      billingPeriodAdjustmentDays: periodText === null ? saved.billingPeriodAdjustmentDays : Number(periodText),
    };
    if (await save(next, { title: 'Organisation controls saved', section: 'organization' })) undo();
  };

  return (
    <RpSettingsPage
      title="Organisation controls"
      icon={Building2}
      loading={loading}
      failed={failed}
      readOnly={!canEdit && 'You can view these controls. Changing them needs Edit on Recurring Payments › Settings.'}
      badge={<UnsavedBadge show={changed} />}
      actions={canEdit ? <SaveActions dirty={changed} saving={saving} disabled={blocked} onSave={submit} onReset={undo} /> : undefined}
    >
      <SettingsColumns>
        <SettingsSection title="Bills" icon={FileText}>
          <SwitchRow
            label="A bill is needed before approval"
            description="An approver cannot approve a payment without a bill amount, and a manual payment cannot be sent on without its bill."
            checked={value.requireBillBeforeApproval}
            disabled={!canEdit}
            onCheckedChange={(checked) => update({ requireBillBeforeApproval: checked })}
          />
          <SwitchRow
            label="Fill bills with AI"
            description="Submit Bill offers to read the PDF or photo of a bill and fill the form. The bill is sent to Claude to be read. The person still checks and submits it, and may always type it by hand."
            checked={value.billScanning}
            disabled={!canEdit}
            onCheckedChange={(checked) => update({ billScanning: checked })}
          />
          <RpField
            label="Warn when a bill differs by (%)"
            htmlFor="variance"
            info="A bill is marked when it is this much above or below the previous bill, the average of the last 3 or 6, or the master’s expected amount. It is a warning only; the payment still goes on."
            error={varianceProblem}
          >
            <Input id="variance" className="max-w-[10rem]" type="number" min={1} max={1000} step="any" value={variance} onChange={(event) => setVarianceText(event.target.value)} disabled={!canEdit} aria-invalid={Boolean(varianceProblem) || undefined} />
          </RpField>
          <RpField
            label="Billing period may be moved by (days)"
            htmlFor="period-days"
            info="How far either end of a billing period may be moved when the bill is collected, counted from the period the payment was raised with. 0 locks the period."
            error={periodProblem}
          >
            <Input id="period-days" className="max-w-[10rem]" type="number" min={0} max={31} value={period} onChange={(event) => setPeriodText(event.target.value)} disabled={!canEdit} aria-invalid={Boolean(periodProblem) || undefined} />
          </RpField>
        </SettingsSection>

        <SettingsSection title="Payments" icon={WalletCards}>
          <SwitchRow
            label="Expect a transaction reference"
            description="A payment made other than in cash with no UTR, cheque or reference number is listed in the Missing Documents report."
            checked={value.requireTransactionReference}
            disabled={!canEdit}
            onCheckedChange={(checked) => update({ requireTransactionReference: checked })}
          />
          <SwitchRow
            label="Lock old payments on cancelled ones"
            description="Money recorded here by hand, before bills were paid through Expenses, cannot be reversed on a cancelled or waived payment."
            checked={value.lockClosedPayments}
            disabled={!canEdit}
            onCheckedChange={(checked) => update({ lockClosedPayments: checked })}
          />
          <SwitchRow
            label="Allow finished payments to be reopened"
            description="Someone with the Reopen right may send a closed, cancelled, rejected or waived payment, or an approved one not yet with Expenses, back to a workflow step, with a reason. Off, nobody can."
            checked={value.allowAuthorizedReopen}
            disabled={!canEdit}
            onCheckedChange={(checked) => update({ allowAuthorizedReopen: checked })}
          />
        </SettingsSection>
      </SettingsColumns>
    </RpSettingsPage>
  );
}
