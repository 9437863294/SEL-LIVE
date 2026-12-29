'use client';

/** A PO's details, as the New PO dialog and the setup page's Details tab both show them; and the principal employer dialog. */

import { useState } from 'react';
import { Building2, Copy, FileText, Printer, Save } from 'lucide-react';
import { orderPatchSchema, orderSchema, principalSchema } from '@/lib/compliance/schemas';
import type { ComplianceOrder, Principal } from '@/lib/compliance/types';
import { HrDialogSection, HrDialogSections, HrThemedDialog } from '../hr-dialog-kit';
import { apiGet, apiSend, type Bootstrap, type OrderDetail } from './api';
import { ChoiceField, COMPLIANCE_EYEBROW, DialogActions, NumberField, problemsOf, TextField, useAction } from './kit';

export interface OrderDraft {
  poNumber: string; title: string; shortName: string; principalId: string; placeOfWork: string; contractor: string; establishment: string; establishmentFormal: string;
  startDate: string; endDate: string; vendorCode: string; status: 'active' | 'closed'; submissionDueDay: string;
}
export const draftOf = (order: Partial<ComplianceOrder>): OrderDraft => ({
  poNumber: order.poNumber ?? '', title: order.title ?? '', shortName: order.shortName ?? '', principalId: order.principalId ?? '', placeOfWork: order.placeOfWork ?? '', contractor: order.contractor ?? '',
  establishment: order.establishment ?? '', establishmentFormal: order.establishmentFormal ?? '', startDate: order.startDate ?? '', endDate: order.endDate ?? '', vendorCode: order.vendorCode ?? '', status: order.status ?? 'active',
  submissionDueDay: String(order.submissionDueDay ?? 15),
});
export const detailsOf = (draft: OrderDraft) => ({ ...draft, endDate: draft.endDate || null, submissionDueDay: Number(draft.submissionDueDay) });

export function OrderFields({ draft, set, problems, principals, disabled = false }: { draft: OrderDraft; set: (change: Partial<OrderDraft>) => void; problems: Record<string, string>; principals: readonly Pick<Principal, 'id' | 'shortName' | 'active'>[]; disabled?: boolean }) {
  const text = (key: keyof OrderDraft) => ({ value: draft[key], onChange: (value: string) => set({ [key]: value }), error: problems[key], disabled });
  return (
    <HrDialogSections columns={2}>
      <HrDialogSection icon={FileText} title="Purchase order" tone="violet">
        <TextField label="PO number" required {...text('poNumber')} />
        <ChoiceField label="Principal employer" required {...text('principalId')} choices={principals.filter((entry) => entry.active || entry.id === draft.principalId).map((entry) => ({ value: entry.id, label: entry.shortName }))} />
        <TextField label="Title" required className="sm:col-span-2" {...text('title')} />
        <TextField label="Short name for files" required tip="Starts the name of every generated file, so it must be different for each PO. For example: TPSODL 12345." {...text('shortName')} />
        <TextField label="BAMS vendor code" {...text('vendorCode')} />
        <TextField label="Start date" required type="date" {...text('startDate')} />
        <TextField label="End date" type="date" min={draft.startDate} tip="Leave empty while the PO is open-ended." {...text('endDate')} />
        <NumberField label="Submission due day" required tip="The day of the following month by which the documents must be verified on BAMS." {...text('submissionDueDay')} />
        <ChoiceField label="Status" required value={draft.status} onChange={(value) => set({ status: value as OrderDraft['status'] })} disabled={disabled} choices={[{ value: 'active', label: 'Active' }, { value: 'closed', label: 'Closed' }]} />
      </HrDialogSection>
      <HrDialogSection icon={Printer} title="Printed on the registers" tone="blue" columns={1}>
        <TextField label="Establishment name" required {...text('establishment')} tip="On the muster roll, overtime, fines and equal remuneration registers." />
        <TextField label="Establishment name in full" required {...text('establishmentFormal')} tip="On Forms D, 9 and 26." />
        <TextField label="Contractor name and address" multiline {...text('contractor')} />
        <TextField label="Place of work" multiline {...text('placeOfWork')} />
      </HrDialogSection>
    </HrDialogSections>
  );
}

const NO_RATES = { 'Un Skilled': 0, 'Semi Skilled': 0, Skilled: 0, 'High Skilled': 0 };

/** Adds a PO with the standard rules and checklist, or a copy of another PO's. */
export function NewOrderDialog({ boot, onClose, onSaved }: { boot: Bootstrap; onClose: () => void; onSaved: (order: ComplianceOrder) => void }) {
  const { busy, run, fields } = useAction();
  const active = boot.principals.filter((entry) => entry.active);
  const [draft, setDraft] = useState<OrderDraft>(() => draftOf({ ...boot.newOrder, principalId: active.length === 1 ? active[0].id : '' }));
  const [copyFrom, setCopyFrom] = useState('');
  // The rates are typed on the setup page, from the notification's own date.
  const value = { ...detailsOf(draft), rules: boot.newOrder.rules, profile: boot.newOrder.profile, wageRates: draft.startDate ? [{ effectiveFrom: draft.startDate, rates: NO_RATES }] : [] };
  const problems = problemsOf(orderSchema, value);
  const first = Object.values(problems)[0];
  const submit = async () => {
    if (first) return;
    const result = await run('save', async () => {
      const like = copyFrom ? (await apiGet<OrderDetail>(`orders/${copyFrom}`)).order : null;
      return apiSend<{ order: ComplianceOrder }>('POST', 'orders', like ? { ...value, rules: like.rules, profile: like.profile, wageRates: like.wageRates } : value);
    }, 'Purchase order added');
    if (result) onSaved(result.order);
  };
  return (
    <HrThemedDialog
      open onOpenChange={(open) => !open && onClose()} preventClose={busy !== null} size="xl" eyebrow={COMPLIANCE_EYEBROW} title="Add purchase order" subtitle="Wages, the checklist and the people come next, on its setup page."
      onSubmit={submit} message={first ?? 'Ready to add.'} messageTone={first ? 'warn' : 'ok'} actions={<DialogActions onCancel={onClose} busy={busy !== null} disabled={Boolean(first)} label="Add purchase order" icon={<Save className="h-4 w-4" />} />}
    >
      <OrderFields draft={draft} set={(change) => setDraft((now) => ({ ...now, ...change }))} problems={{ ...problemsTyped(draft, problems), ...fields }} principals={boot.principals} />
      {boot.orders.length > 0 && (
        <HrDialogSection icon={Copy} title="Wages, rules and checklist" tone="mint">
          <ChoiceField label="Start from" value={copyFrom} onChange={setCopyFrom} none="The standard rules and checklist" choices={boot.orders.map((entry) => ({ value: entry.id, label: `A copy of ${entry.shortName}` }))} tip="Everything can be changed on this purchase order afterwards, without touching the other one." />
        </HrDialogSection>
      )}
    </HrThemedDialog>
  );
}
export const orderProblems = (draft: OrderDraft) => problemsOf(orderPatchSchema, detailsOf(draft));
/** Only what is wrong with something typed; the footer says what is still empty. */
function problemsTyped<T extends object>(draft: T, problems: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(problems).filter(([key]) => draft[key as keyof T]));
}

export function PrincipalDialog({ principal, onClose, onSaved }: { principal: Principal | null; onClose: () => void; onSaved: () => void }) {
  const { busy, run, fields } = useAction();
  const [draft, setDraft] = useState({ shortName: principal?.shortName ?? '', legalName: principal?.legalName ?? '', printedName: principal?.printedName ?? '', portalName: principal?.portalName ?? 'BAMS', active: principal?.active ?? true });
  const problems = problemsOf(principalSchema, draft);
  const first = Object.values(problems)[0];
  const text = (key: 'shortName' | 'legalName' | 'printedName' | 'portalName') => ({ value: draft[key], onChange: (value: string) => setDraft((now) => ({ ...now, [key]: value })), error: fields[key] ?? (draft[key] ? problems[key] : undefined) });
  const submit = async () => {
    if (first) return;
    const saved = await run('save', () => apiSend(principal ? 'PATCH' : 'POST', principal ? `principals/${principal.id}` : 'principals', draft), 'Principal employer saved');
    if (saved) onSaved();
  };
  return (
    <HrThemedDialog
      open onOpenChange={(open) => !open && onClose()} preventClose={busy !== null} size="md" eyebrow={COMPLIANCE_EYEBROW} title={principal ? 'Edit principal employer' : 'Add principal employer'}
      onSubmit={submit} message={first} messageTone="warn" actions={<DialogActions onCancel={onClose} busy={busy !== null} disabled={Boolean(first)} label="Save" icon={<Save className="h-4 w-4" />} />}
    >
      <HrDialogSection icon={Building2} title="Principal employer" tone="violet">
        <TextField label="Short name" required placeholder="TPSODL" {...text('shortName')} />
        <TextField label="Portal name" required {...text('portalName')} />
        <TextField label="Full legal name" required className="sm:col-span-2" tip="Printed on Form D as the owner." {...text('legalName')} />
        <TextField label="Name printed on registers" placeholder={draft.shortName || 'The short name'} tip="On the other registers. Leave empty to print the short name." {...text('printedName')} />
        <ChoiceField label="Status" required value={draft.active ? 'active' : 'inactive'} onChange={(value) => setDraft((now) => ({ ...now, active: value === 'active' }))} choices={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} />
      </HrDialogSection>
    </HrThemedDialog>
  );
}
