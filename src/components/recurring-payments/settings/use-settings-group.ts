'use client';

import { useCallback, useEffect, useState } from 'react';
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { useAuth } from '@/components/auth/AuthProvider';
import { useToast } from '@/hooks/use-toast';
import { diffFields, type FieldChange } from '@/lib/activity-logger';
import { db } from '@/lib/firebase';
import { mergeRecurringPaymentSettings, RP_COLLECTIONS, type RecurringPaymentSettings } from '@/lib/recurring-payments';
import { logRecurringActivity } from '@/lib/recurring-payments-activity';

export type RpSettingsGroup = 'notifications' | 'automation' | 'controls' | 'eApproval' | 'expense';

export const settingsDocId = (organizationId: string) => organizationId.replace(/[^a-zA-Z0-9_-]/g, '_');

/**
 * One group of the organization's settings, with an edit that is kept apart from what is stored.
 *
 * Only that group is written. The page used to write the whole document back, so two people saving
 * different settings pages could undo each other. And a read that failed left the form on the
 * defaults with Save still on; `failed` holds Save back.
 */
export function useSettingsGroup<K extends RpSettingsGroup>(organizationId: string, group: K) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [stored, setStored] = useState<RecurringPaymentSettings>(() => mergeRecurringPaymentSettings(undefined, organizationId));
  const [edited, setEdited] = useState<RecurringPaymentSettings[K] | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(
    () =>
      onSnapshot(
        doc(db, RP_COLLECTIONS.settings, settingsDocId(organizationId)),
        (snapshot) => {
          setStored(mergeRecurringPaymentSettings(snapshot.data() as Partial<RecurringPaymentSettings> | undefined, organizationId));
          setFailed(false);
          setLoading(false);
        },
        () => {
          setFailed(true);
          setLoading(false);
        },
      ),
    [organizationId],
  );

  const saved = stored[group];
  const value = edited ?? saved;
  const dirty = edited !== null && JSON.stringify(edited) !== JSON.stringify(saved);

  const update = useCallback(
    (patch: Partial<RecurringPaymentSettings[K]>) => setEdited((current) => ({ ...(current ?? saved), ...patch })),
    [saved],
  );
  const reset = useCallback(() => setEdited(null), []);

  /** Writes the group and records who changed what. Shows its own toasts; true when it was saved. */
  const save = useCallback(
    async (next: RecurringPaymentSettings[K], options: { title: string; action?: string; section?: string; /** For the audit log, where the stored shape would not read well. */ changes?: Record<string, FieldChange> }) => {
      if (failed) return false;
      setSaving(true);
      try {
        await setDoc(
          doc(db, RP_COLLECTIONS.settings, settingsDocId(organizationId)),
          { organizationId, [group]: next, updatedAt: serverTimestamp() },
          { merge: true },
        );
        logRecurringActivity(user, options.action ?? 'Update Settings', {
          section: options.section,
          changes: options.changes ?? diffFields(saved, next),
        });
        setEdited(null);
        toast({ title: options.title });
        return true;
      } catch {
        toast({ title: 'The settings could not be saved', description: 'Check your connection, and that you still have the Edit right on these settings.', variant: 'destructive' });
        return false;
      } finally {
        setSaving(false);
      }
    },
    [failed, group, organizationId, saved, toast, user],
  );

  return { settings: stored, saved, value, update, reset, save, dirty, loading, failed, saving };
}
