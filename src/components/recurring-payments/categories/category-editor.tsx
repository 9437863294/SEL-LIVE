'use client';

/** Adding or changing one payment category, and what else to change when it is renamed. */

import { useState, type ReactNode } from 'react';
import { addDoc, collection, doc, getDocs, query, serverTimestamp, where, writeBatch } from 'firebase/firestore';
import { AlertTriangle } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { FormDialog } from '@/components/shared/form-dialog';
import { InfoTip } from '@/components/shared/info-tip';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/lib/firebase';
import { RP_COLLECTIONS, visibleObligations, type PaymentObligation, type RecurringPaymentMaster } from '@/lib/recurring-payments';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';
import { ControlledField, ControlledToggleLabel } from '../controlled-field';
import { useFieldControl, validateFieldControlRequirements } from '../use-field-control';
import { CategoryFieldBuilder, CategoryFieldPreview } from './category-fields';
import { CATEGORY_AMOUNT_TYPES, CATEGORY_FREQUENCIES, categoryProblem, nextCategoryOrder, storedFields, type PaymentCategory } from './category-model';

/** A rename, its masters and its approval rules go in one batch of at most 500 writes. */
const MAX_MASTERS_IN_RENAME = 200;
const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? '' : 's'}`;

interface Rename {
  from: string;
  to: string;
  masters: string[];
  rules: string[];
  payments: number;
}

/** The records that store a category's name, exactly as written. */
async function loadCategoryUsage(organizationId: string, name: string): Promise<Pick<Rename, 'masters' | 'rules' | 'payments'>> {
  const carrying = (collectionName: string) => getDocs(query(collection(db, collectionName), where('organizationId', '==', organizationId), where('category', '==', name)));
  const [masters, payments, rules] = await Promise.all([carrying(RP_COLLECTIONS.masters), carrying(RP_COLLECTIONS.payments), carrying(RP_COLLECTIONS.approvalRules)]);
  return {
    masters: masters.docs.filter((item) => !(item.data() as RecurringPaymentMaster).deleted).map((item) => item.id),
    payments: visibleObligations(payments.docs.map((item) => item.data() as PaymentObligation)).length,
    rules: rules.docs.map((item) => item.id),
  };
}

export function CategoryEditor({ value, categories, onClose }: { value: Partial<PaymentCategory>; categories: PaymentCategory[]; onClose: () => void }) {
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { toast } = useToast();
  const { field } = useFieldControl('category');
  const organizationId = user?.organizationId || 'default';
  const [draft, setDraft] = useState<Partial<PaymentCategory>>(() => ({ ...value, dynamicFields: value.dynamicFields ?? [] }));
  const [saving, setSaving] = useState(false);
  const [rename, setRename] = useState<Rename | null>(null);
  const fields = draft.dynamicFields ?? [];
  const set = <K extends keyof PaymentCategory>(key: K, next: PaymentCategory[K]) => setDraft((current) => ({ ...current, [key]: next }));

  async function submit() {
    if (!user || saving) return;
    const problem = categoryProblem(draft, categories);
    if (problem) return toast({ title: problem, variant: 'destructive' });
    const missingLabel = validateFieldControlRequirements('category', draft as Record<string, unknown>, field);
    if (missingLabel) return toast({ title: `${missingLabel} is required`, variant: 'destructive' });
    const to = draft.name!.trim();
    if (!draft.id || !value.name || value.name === to) return void (await store(null, false, false));
    setSaving(true);
    try {
      const usage = await loadCategoryUsage(organizationId, value.name);
      if (usage.masters.length || usage.rules.length || usage.payments) {
        setRename({ from: value.name, to, ...usage });
        return;
      }
    } catch {
      toast({ title: 'The name was not changed', description: 'What still uses the old name could not be checked. Try again.', variant: 'destructive' });
      return;
    } finally {
      setSaving(false);
    }
    await store(null, false, false);
  }

  async function store(renamed: Rename | null, changeMasters: boolean, changeRules: boolean): Promise<boolean> {
    if (!user) return false;
    setSaving(true);
    try {
      const name = draft.name!.trim();
      const payload = {
        name,
        code: draft.code?.trim() || '',
        icon: draft.icon?.trim() || '',
        description: draft.description?.trim() || '',
        defaultFrequency: draft.defaultFrequency || 'Monthly',
        amountType: draft.amountType || 'Variable',
        billRequired: draft.billRequired !== false,
        approvalRequired: draft.approvalRequired !== false,
        paymentProofRequired: draft.paymentProofRequired !== false,
        active: draft.active !== false,
        dynamicFields: storedFields(draft.dynamicFields),
        organizationId,
        // A category at the top has order 0, which must not be taken for "no order yet".
        order: draft.order ?? nextCategoryOrder(categories),
        updatedAt: serverTimestamp(),
        updatedBy: user.id,
      };
      let savedId = draft.id;
      if (draft.id) {
        const batch = writeBatch(db);
        batch.update(doc(db, RP_COLLECTIONS.categories, draft.id), payload);
        for (const id of (changeMasters && renamed?.masters) || []) {
          const master = doc(db, RP_COLLECTIONS.masters, id);
          batch.update(master, { category: name, updatedAt: serverTimestamp(), updatedBy: user.id });
          batch.set(doc(collection(master, RP_COLLECTIONS.auditLogs)), {
            organizationId,
            masterId: id,
            action: 'Category renamed',
            summary: `Category changed from ${renamed!.from} to ${name}`,
            userId: user.id,
            userName: user.name || '',
            createdAt: serverTimestamp(),
          });
        }
        for (const id of (changeRules && renamed?.rules) || []) batch.update(doc(db, RP_COLLECTIONS.approvalRules, id), { category: name, updatedAt: serverTimestamp() });
        await batch.commit();
      } else {
        savedId = (await addDoc(collection(db, RP_COLLECTIONS.categories), { ...payload, createdAt: serverTimestamp(), createdBy: user.id })).id;
      }
      logRecurringActivity(user, draft.id ? 'Update Category' : 'Create Category', {
        code: payload.code || undefined,
        active: payload.active,
        renamedFrom: renamed?.from,
        mastersRenamed: (changeMasters && renamed?.masters.length) || undefined,
        approvalRulesRenamed: (changeRules && renamed?.rules.length) || undefined,
      }, { recordId: savedId, recordRef: name });
      toast({ title: draft.id ? 'Category updated' : 'Category created' });
      onClose();
      return true;
    } catch {
      toast({ title: 'Category could not be saved', variant: 'destructive' });
      return false;
    } finally {
      setSaving(false);
    }
  }

  const select = (key: 'defaultFrequency' | 'amountType', fallback: string, options: readonly string[]) => (
    <ControlledField setting={field(key)} htmlFor={`category-${key}`}>
      <Select value={draft[key] || fallback} onValueChange={(next) => set(key, next)}>
        <SelectTrigger id={`category-${key}`}><SelectValue /></SelectTrigger>
        <SelectContent>{options.map((option) => <SelectItem key={option} value={option}>{option}</SelectItem>)}</SelectContent>
      </Select>
    </ControlledField>
  );

  return (
    <>
      <FormDialog open onOpenChange={(open) => !open && onClose()} size="xl" title={draft.id ? 'Edit category' : 'Add category'} onSubmit={submit} submitLabel="Save category" submitting={saving}>
        <Section title="Category">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <ControlledField setting={field('name')}><Input value={draft.name || ''} onChange={(event) => set('name', event.target.value)} autoComplete="off" /></ControlledField>
            <ControlledField setting={field('code')}><Input value={draft.code || ''} onChange={(event) => set('code', event.target.value)} /></ControlledField>
            <ControlledField setting={field('icon')}><Input value={draft.icon || ''} onChange={(event) => set('icon', event.target.value)} /></ControlledField>
            <ControlledField setting={field('description')} className="space-y-1.5 sm:col-span-3"><Textarea rows={2} value={draft.description || ''} onChange={(event) => set('description', event.target.value)} /></ControlledField>
          </div>
        </Section>
        <Section title="Usual terms" info="A new recurring master in this category starts with this frequency and amount type. Bill, approval and proof are a note of what this kind of payment usually needs: the workflow and the approval rules decide what is asked for.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {select('defaultFrequency', 'Monthly', CATEGORY_FREQUENCIES)}
            {select('amountType', 'Variable', CATEGORY_AMOUNT_TYPES)}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
            {(['billRequired', 'approvalRequired', 'paymentProofRequired'] as const).filter((key) => field(key).visible).map((key) => (
              <label key={key} className="flex items-center gap-2 text-sm">
                <Checkbox checked={draft[key] !== false} onCheckedChange={(checked) => set(key, checked === true)} />
                <span><ControlledToggleLabel setting={field(key)} /></span>
              </label>
            ))}
          </div>
        </Section>
        <Section title="Extra fields" info="Details only this kind of payment has, such as a meter number or a policy number. The recurring master form asks for them when this category is chosen.">
          <div className="space-y-3">
            <CategoryFieldBuilder fields={fields} onChange={(next) => set('dynamicFields', next)} />
            <CategoryFieldPreview fields={fields} />
          </div>
        </Section>
      </FormDialog>
      {rename && (
        <CategoryRenameDialog
          rename={rename}
          canEditMasters={can('Edit', 'Recurring Payments.Recurring Masters') && rename.masters.length <= MAX_MASTERS_IN_RENAME}
          canEditRules={can('Edit', 'Recurring Payments.Settings') || can('Manage Approval Rules', 'Recurring Payments.Settings')}
          onCancel={() => setRename(null)}
          onConfirm={async (changeMasters, changeRules) => {
            // Rejecting keeps the dialog open; `store` has already said what went wrong.
            if (!(await store(rename, changeMasters, changeRules))) throw new Error('not saved');
          }}
        />
      )}
    </>
  );
}

function Section({ title, info, children }: { title: string; info?: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border p-4">
      <h3 className="mb-3 flex items-center gap-1.5 text-sm font-semibold">{title}{info && <InfoTip label={`About ${title.toLowerCase()}`}>{info}</InfoTip>}</h3>
      {children}
    </section>
  );
}

function CategoryRenameDialog({ rename, canEditMasters, canEditRules, onCancel, onConfirm }: { rename: Rename; canEditMasters: boolean; canEditRules: boolean; onCancel: () => void; onConfirm: (changeMasters: boolean, changeRules: boolean) => Promise<void> }) {
  const [masters, setMasters] = useState(canEditMasters && rename.masters.length > 0);
  const [rules, setRules] = useState(canEditRules && rename.rules.length > 0);
  const left = [
    rename.masters.length > 0 && !masters && `${count(rename.masters.length, 'master')} will go on raising payments under “${rename.from}”${canEditMasters ? '' : ' (changing masters needs its own permission)'}.`,
    rename.rules.length > 0 && !rules && `${count(rename.rules.length, 'approval rule')} will still look for “${rename.from}” and not apply to payments under “${rename.to}”${canEditRules ? '' : ' (changing rules needs its own permission)'}.`,
  ].filter((line): line is string => Boolean(line));
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onCancel()}
      title="Change the category's name?"
      description={`“${rename.from}” becomes “${rename.to}”.`}
      confirmLabel="Change the name"
      onConfirm={() => onConfirm(masters, rules)}
    >
      <div className="space-y-3 text-sm">
        <p>{count(rename.masters.length, 'recurring master')}, {count(rename.payments, 'payment')} and {count(rename.rules.length, 'approval rule')} carry the old name.</p>
        {canEditMasters && rename.masters.length > 0 && (
          <label className="flex items-start gap-2.5"><Checkbox className="mt-0.5" checked={masters} onCheckedChange={(checked) => setMasters(checked === true)} /><span>Change it on the {count(rename.masters.length, 'master')} too</span></label>
        )}
        {canEditRules && rename.rules.length > 0 && (
          <label className="flex items-start gap-2.5"><Checkbox className="mt-0.5" checked={rules} onCheckedChange={(checked) => setRules(checked === true)} /><span>Change it on the {count(rename.rules.length, 'approval rule')} too</span></label>
        )}
        {left.length > 0 && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="space-y-1">{left.map((line) => <p key={line}>{line}</p>)}</div>
          </div>
        )}
        {rename.payments > 0 && <p className="text-muted-foreground">Payments already raised keep the old name, and reports list them under it.</p>}
      </div>
    </ConfirmDialog>
  );
}
