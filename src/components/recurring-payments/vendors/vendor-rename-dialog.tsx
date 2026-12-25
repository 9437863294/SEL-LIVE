'use client';

/**
 * Asked before a vendor is saved under a new name. Masters and payments carry the vendor's name, not
 * its id, so this says how many stay under the old one and offers to change the masters, which would
 * otherwise go on raising payments in the old name.
 */

import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Checkbox } from '@/components/ui/checkbox';

export interface VendorRename {
  from: string;
  to: string;
  masters: number;
  payments: number;
}

const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? '' : 's'}`;

export function VendorRenameDialog({ rename, canEditMasters, onCancel, onConfirm }: { rename: VendorRename; canEditMasters: boolean; onCancel: () => void; onConfirm: (changeMasters: boolean) => Promise<void> }) {
  const [changeMasters, setChangeMasters] = useState(canEditMasters);
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onCancel()}
      title="Change the vendor's name?"
      description={`“${rename.from}” becomes “${rename.to}”.`}
      confirmLabel="Change the name"
      onConfirm={() => onConfirm(rename.masters > 0 && canEditMasters && changeMasters)}
    >
      <div className="space-y-3 text-sm">
        <p>{count(rename.masters, 'recurring master')} and {count(rename.payments, 'payment')} carry the old name.</p>
        {rename.masters > 0 && canEditMasters && (
          <label className="flex items-start gap-2.5 rounded-lg border p-3">
            <Checkbox checked={changeMasters} onCheckedChange={(checked) => setChangeMasters(checked === true)} className="mt-0.5" />
            <span>Change the name on the {count(rename.masters, 'master')} too, so new payments carry the new name</span>
          </label>
        )}
        {rename.masters > 0 && !(canEditMasters && changeMasters) && (
          <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>These masters will go on raising payments under “{rename.from}”{canEditMasters ? '' : '. Changing them needs permission to edit recurring masters'}.</span>
          </p>
        )}
        {rename.payments > 0 && <p className="text-muted-foreground">The payments keep the name they were raised under. This vendor&apos;s page and statement go on showing them; reports list them under the old name.</p>}
      </div>
    </ConfirmDialog>
  );
}
