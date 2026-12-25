'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { GitBranch, Link2, RefreshCw, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { SettingsNotice, SettingsSection, SwitchRow } from '@/components/settings/settings-ui';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/lib/firebase';
import {
  recurringMirrorAction,
  recurringMirrorMode,
  RP_COLLECTIONS,
  visibleObligations,
  type PaymentObligation,
  type RecurringEApprovalSettings,
} from '@/lib/recurring-payments';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { recurringPaymentEApprovalActor, sweepRecurringPaymentApprovals } from '@/lib/recurring-payments-e-approval-service';
import { RpField, RpSettingsPage, SaveActions, UnsavedBadge } from './settings/settings-frame';
import { plural } from './settings/settings-summary';
import { useSettingsGroup } from './settings/use-settings-group';
import { useWorkflowSteps } from './use-rp-data';

type ApprovalTypeRow = { id: string; name: string; active?: boolean };

/** `sweepRecurringPaymentApprovals` works through at most this many payments at a time. */
const SWEEP_SIZE = 100;

/**
 * The switch that decides whether these two modules are connected at all.
 *
 * Off by default and reversible at any time, because that is the promise the link is built on:
 * Recurring Payments and E-Approval each work on their own, and mirroring is something an
 * organization turns on when it wants one file in one place rather than a coupling it inherits.
 * Turning it off stops new mirrors and leaves existing approvals exactly as they are — their trail
 * is a record of decisions that were genuinely taken, and deleting it to tidy up a setting change
 * would be the wrong call.
 */
export default function RecurringEApprovalSettingsPage() {
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const organizationId = user?.organizationId || 'default';
  const canEdit = can('Edit', 'Recurring Payments.Settings');
  // The sweep reads the saved settings, not this form, so it is held back while the two differ
  // rather than mirroring under a scope or amount the screen no longer shows.
  const { value: settings, update, reset, save, dirty, loading, failed, saving } = useSettingsGroup(organizationId, 'eApproval');
  const workflow = useWorkflowSteps();
  const [types, setTypes] = useState<ApprovalTypeRow[]>([]);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    let live = true;
    getDocs(collection(db, 'eApprovalTypes'))
      .then((snapshot) => {
        if (live) setTypes(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<ApprovalTypeRow, 'id'>) })).filter((row) => row.active !== false));
      })
      // Without the list the stored type still shows, by the name saved beside it.
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const mirrored = useMemo(
    () => workflow.filter((step) => settings.scope === 'All' || recurringMirrorMode(step) === 'Decision'),
    [workflow, settings.scope],
  );
  const typeOptions =
    settings.approvalTypeId && !types.some((type) => type.id === settings.approvalTypeId)
      ? [...types, { id: settings.approvalTypeId, name: settings.approvalTypeName || 'Type no longer in use' }]
      : types;

  /**
   * Mirrors every open obligation that does not have an approval yet.
   *
   * The link cannot be driven from the nightly generation job — that runs server-side under the
   * Admin SDK, while this is a client module acting as the signed-in user — so this is how a payment
   * generated overnight, or the whole backlog on the day the link is switched on, gets into
   * E-Approval without waiting for somebody to open each one.
   */
  async function sweep() {
    const actor = recurringPaymentEApprovalActor(user);
    if (!actor) return;
    try {
      const snapshot = await getDocs(query(collection(db, RP_COLLECTIONS.payments), where('organizationId', '==', organizationId)));
      const payments = visibleObligations(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as PaymentObligation));
      // Those without an approval first: one pass is capped, and in stored order a second pass began
      // with the same payments again and never reached the rest.
      payments.sort((a, b) => Number(Boolean(a.eApproval?.requestId)) - Number(Boolean(b.eApproval?.requestId)));
      const result = await sweepRecurringPaymentApprovals(payments, actor, { limit: SWEEP_SIZE });
      logRecurringActivity(user, 'Mirror Payments to E-Approval', { scanned: result.scanned, raised: result.raised, updated: result.updated, failed: result.failed });
      const more = result.scanned >= SWEEP_SIZE ? ` ${SWEEP_SIZE} are done at a time; run it again for the rest.` : '';
      toast({
        title: result.scanned ? `${plural(result.raised, 'approval')} raised, ${result.updated} updated` : 'Nothing to send',
        description: result.failed
          ? `${plural(result.failed, 'payment')} could not be sent. ${result.errors.join(' ')}${more}`
          : result.scanned
            ? `Checked ${plural(result.scanned, 'payment')}.${more}`
            : 'No open payment matches the settings above.',
        variant: result.failed ? 'destructive' : undefined,
      });
    } catch (error) {
      toast({ title: 'The payments could not be sent', description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    }
  }

  const locked = !canEdit || !settings.enabled;
  return (
    <RpSettingsPage
      title="E-Approval link"
      icon={Link2}
      loading={loading}
      failed={failed}
      readOnly={!canEdit && 'You can view these settings. Changing them needs Edit on Recurring Payments › Settings.'}
      badge={<UnsavedBadge show={dirty} />}
      actions={
        canEdit ? (
          <>
            {settings.enabled && (
              <Button variant="outline" onClick={() => setConfirming(true)} disabled={dirty || failed}>
                <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Send open payments
              </Button>
            )}
            <SaveActions
              dirty={dirty}
              saving={saving}
              disabled={failed}
              onSave={() => void save(settings, { title: 'E-Approval link saved', action: 'Update E-Approval Settings' })}
              onReset={reset}
            />
          </>
        ) : undefined
      }
    >
      <SettingsSection title="Link to E-Approval" icon={ShieldCheck}>
        <SwitchRow
          label="Show payments in E-Approval as well"
          description={
            settings.enabled
              ? 'On. Each payment also has one request in E-Approval, with the same steps and people. Either side can act, and the other follows.'
              : 'Off. Each module works on its own, and nothing is written to E-Approval. Requests already raised stay as they are.'
          }
          checked={settings.enabled}
          disabled={!canEdit}
          onCheckedChange={(enabled) => update({ enabled })}
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <RpField
            label="Steps to show there"
            htmlFor="link-scope"
            info="With every step, bill collection and payment processing appear too, but are completed on the payment’s own form because they need a bill number or a UTR. With decision steps only, they stay in this module."
          >
            <Select value={settings.scope} disabled={locked} onValueChange={(scope) => update({ scope: scope as RecurringEApprovalSettings['scope'] })}>
              <SelectTrigger id="link-scope"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="All">Every step</SelectItem>
                <SelectItem value="Decision">Decision steps only</SelectItem>
              </SelectContent>
            </Select>
          </RpField>
          <RpField label="Only payments of at least" htmlFor="link-minimum" info="Compared with the bill once it is in, and with the expected amount before that. 0 sends every payment.">
            <Input
              id="link-minimum"
              type="number"
              min="0"
              step="any"
              value={settings.minAmount}
              disabled={locked}
              onChange={(event) => update({ minAmount: Math.max(0, Number(event.target.value) || 0) })}
            />
          </RpField>
          <RpField label="Approval type" htmlFor="link-type" info="Used by E-Approval for its reports and reference numbers. The steps always come from the payment workflow.">
            <Select
              value={settings.approvalTypeId || 'none'}
              disabled={locked}
              onValueChange={(value) =>
                update({
                  approvalTypeId: value === 'none' ? '' : value,
                  approvalTypeName: value === 'none' ? '' : typeOptions.find((type) => type.id === value)?.name || '',
                })
              }
            >
              <SelectTrigger id="link-type"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No type</SelectItem>
                {typeOptions.map((type) => <SelectItem key={type.id} value={type.id}>{type.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </RpField>
        </div>
        <SwitchRow
          label="Mark these requests confidential"
          description="In E-Approval, only the people on them and those with confidential access can open them."
          checked={settings.confidential}
          disabled={locked}
          onCheckedChange={(confidential) => update({ confidential })}
        />
        {settings.enabled && (
          <SettingsNotice title={dirty ? 'Save before sending open payments' : 'New payments appear once somebody opens them'}>
            {dirty
              ? 'Sending uses the saved settings, not the ones being edited.'
              : 'The nightly run cannot write to E-Approval. A payment it raises is sent the first time anybody opens or works it, or with Send open payments.'}
          </SettingsNotice>
        )}
      </SettingsSection>

      <TableCard
        icon={GitBranch}
        title="Steps as E-Approval shows them"
        count={mirrored.length}
        noun="step"
        scroll="natural"
        descriptionAs="info"
        description={
          <>
            <p>These are the steps of the payment workflow.</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-4">
              <li>A step that falls to the person who owns the payment is signed off by itself, except work that is really theirs, such as collecting the bill. E-Approval’s own setting “Skip self-approval stages” decides this.</li>
              <li>Rejecting on either side rejects the payment. Returning in E-Approval sends it back one step.</li>
              <li>A payment can be unlinked on its own page. Both records stay, and each carries on alone.</li>
            </ul>
          </>
        }
        actions={<Button asChild variant="outline" size="sm"><Link href="/recurring-payments/settings/workflow">Change the workflow</Link></Button>}
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-12">No.</TableHead>
              <TableHead>Step</TableHead>
              <TableHead>In E-Approval</TableHead>
              <TableHead>Completed by</TableHead>
              <TableHead className="text-right">Time allowed</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {mirrored.map((step, index) => {
              const action = recurringMirrorAction(step);
              return (
                <TableRow key={step.id}>
                  <TableCell className="tabular-nums">{index + 1}</TableCell>
                  <TableCell className="font-medium">{step.name}</TableCell>
                  <TableCell><StatusBadge tone={action ? 'info' : 'neutral'}>{action ? 'Decided there' : 'Shown only'}</StatusBadge></TableCell>
                  <TableCell>{action ? `${action}, on either side` : 'The payment’s own form'}</TableCell>
                  <TableCell className="text-right tabular-nums">{plural(step.tat, 'hour')}</TableCell>
                </TableRow>
              );
            })}
            {!mirrored.length && <TableEmpty colSpan={5}>No step can be decided in E-Approval, so nothing would be sent.</TableEmpty>}
          </TableBody>
        </Table>
      </TableCard>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Send open payments to E-Approval?"
        description={`Raises a request for each open payment${settings.minAmount > 0 ? ' at or above the amount set here' : ''} that has none, and brings the others up to date. The people on the current steps are told. Up to ${SWEEP_SIZE} payments are done at a time.`}
        confirmLabel="Send"
        onConfirm={sweep}
      />
    </RpSettingsPage>
  );
}
