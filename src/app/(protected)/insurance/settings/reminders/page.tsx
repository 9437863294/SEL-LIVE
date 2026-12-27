'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, doc, getDoc, getDocs, setDoc } from 'firebase/firestore';
import { AlertTriangle, Loader2, Save } from 'lucide-react';
import { db } from '@/lib/firebase';
import { useAuth } from '@/components/auth/AuthProvider';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { actorFromUser, withUpdateAudit } from '@/lib/audit-fields';
import {
  MAX_REMINDER_DAYS,
  OVERDUE_LIMIT_DAYS,
  parseReminderDays,
  REMINDER_BOOK_LABEL,
  REMINDER_BOOKS,
  reminderSettings,
  type ReminderBook,
  type ReminderSettings,
} from '@/lib/insurance-reminders';
import { INSURANCE_SETTINGS, logInsurance } from '@/lib/insurance-service';
import { personOptionLabel } from '@/lib/people-directory';
import { withDesignations } from '@/lib/people-directory-client';
import type { User } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { HrMultiPicker } from '@/components/hr/hr-multi-picker';
import { InfoTip } from '@/components/shared/info-tip';
import { PageHeader } from '@/components/shared/page-header';
import { AccessDenied, LoadFailed } from '@/components/insurance/insurance-ui';

/** A switch on its own line, its explanation behind an (i). */
function SwitchRow({ id, label, tip, checked, onChange, disabled }: { id: string; label: string; tip: string; checked: boolean; onChange: (on: boolean) => void; disabled: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
      <span className="flex items-center gap-1.5">
        <Label htmlFor={id}>{label}</Label>
        <InfoTip label={`About “${label}”`}>{tip}</InfoTip>
      </span>
      <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </div>
  );
}

/** Who is told about premiums, renewals and licences falling due, and how far ahead. */
export default function InsuranceRemindersPage() {
  const { toast } = useToast();
  const { user } = useAuth();
  const { can, isLoading: authLoading } = useAuthorization();
  const canView = can('View', 'Insurance.Settings');
  const canEdit = can('Edit', 'Insurance.Settings');

  const [settings, setSettings] = useState<ReminderSettings | null>(null);
  /** The days as typed, so a half-written "30, 1" is not tidied away under the cursor. */
  const [days, setDays] = useState<Record<ReminderBook, string>>({ personal: '', project: '', licence: '' });
  const [every, setEvery] = useState('');
  const [people, setPeople] = useState<User[]>([]);
  const [failed, setFailed] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const [stored, users] = await Promise.all([getDoc(doc(db, INSURANCE_SETTINGS, 'reminders')), getDocs(collection(db, 'users'))]);
      const found = reminderSettings(stored.data());
      setSettings(found);
      setDays({ personal: found.books.personal.days.join(', '), project: found.books.project.days.join(', '), licence: found.books.licence.days.join(', ') });
      setEvery(String(found.overdueEvery));
      setPeople(await withDesignations(users.docs.map((d) => ({ id: d.id, ...d.data() } as User))));
    } catch (error) {
      console.error('Error loading insurance reminders:', error);
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (!authLoading && canView) load();
  }, [authLoading, canView, load]);

  const options = useMemo(() => {
    const chosen = new Set(settings ? REMINDER_BOOKS.flatMap((b) => settings.books[b].userIds) : []);
    return people
      .filter((p) => p.status !== 'Inactive' || chosen.has(p.id))
      .map((p) => ({ value: p.id, label: personOptionLabel(p) }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [people, settings]);

  if (!authLoading && !canView) return <AccessDenied what="view insurance reminders" />;
  if (failed) return <LoadFailed what="the reminders" onRetry={() => { setFailed(false); load(); }} />;
  if (!settings) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  const change = (part: Partial<ReminderSettings>) => setSettings((s) => (s ? { ...s, ...part } : s));
  const changeBook = (book: ReminderBook, part: Partial<ReminderSettings['books'][ReminderBook]>) =>
    setSettings((s) => (s ? { ...s, books: { ...s.books, [book]: { ...s.books[book], ...part } } } : s));
  const nobody = REMINDER_BOOKS.filter((b) => settings.books[b].on && settings.books[b].userIds.length === 0);
  const locked = !canEdit || isSaving;

  const save = async () => {
    const actor = actorFromUser(user);
    if (!user || !actor || !canEdit) return;
    const fail = (description: string) => { toast({ title: 'Check the details', description, variant: 'destructive' }); };
    const books = { ...settings.books };
    for (const book of REMINDER_BOOKS) {
      const parsed = parseReminderDays(days[book]);
      if (!parsed) return fail(`${REMINDER_BOOK_LABEL[book]}: enter whole days from 0 to ${MAX_REMINDER_DAYS}, separated by commas.`);
      books[book] = { ...books[book], days: parsed };
    }
    const repeat = Number(every);
    if (every.trim() === '' || !Number.isInteger(repeat) || repeat < 0) return fail('Repeat when overdue must be a whole number of days, or 0 to stop.');
    setIsSaving(true);
    try {
      const next: ReminderSettings = { ...settings, overdueEvery: repeat, books };
      await setDoc(doc(db, INSURANCE_SETTINGS, 'reminders'), { ...next, ...withUpdateAudit(actor) });
      await logInsurance(user, 'Update Insurance Reminders', { id: 'reminders', ref: 'Reminders' }, { ...next });
      setSettings(next);
      setDays({ personal: books.personal.days.join(', '), project: books.project.days.join(', '), licence: books.licence.days.join(', ') });
      toast({ title: 'Reminders saved', description: 'They are used from the next daily run.' });
    } catch (error) {
      console.error('Error saving insurance reminders:', error);
      toast({ title: 'Error', description: 'Failed to save the reminders.', variant: 'destructive' });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="w-full space-y-4">
      <PageHeader
        title="Reminders"
        backHref="/insurance/settings"
        backLabel="Back to settings"
        actions={canEdit ? (
          <Button onClick={save} disabled={isSaving}>
            {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />} Save
          </Button>
        ) : undefined}
      />
      {settings.enabled && nobody.length > 0 && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 text-sm text-amber-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          Nobody is chosen for {nobody.map((b) => REMINDER_BOOK_LABEL[b].toLowerCase()).join(' or ')}, so no reminder is sent for {nobody.length === 1 ? 'it' : 'them'}.
        </div>
      )}
      <Card>
        <CardHeader><CardTitle>Daily Check</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          <SwitchRow
            id="reminders-on" label="Send reminders" checked={settings.enabled} onChange={(enabled) => change({ enabled })} disabled={locked}
            tip="Every morning the people below are told, in the app and on their phone, about what falls due. Each reminder is sent once."
          />
          <SwitchRow
            id="reminders-tasks" label="Raise tasks" checked={settings.raiseTasks} onChange={(raiseTasks) => change({ raiseTasks })} disabled={locked}
            tip="Raise the workflow's tasks in the same run, and tell whoever each is assigned to. Without it a task appears only once somebody opens My Tasks."
          />
          <div className="space-y-2">
            <div className="flex items-center gap-1.5">
              <Label htmlFor="reminders-every">Repeat When Overdue (days)</Label>
              <InfoTip label="About repeating when overdue">
                Once the date has passed, remind again every this many days, for up to {OVERDUE_LIMIT_DAYS} days. 0 stops at the due date.
              </InfoTip>
            </div>
            <Input id="reminders-every" type="number" inputMode="numeric" min={0} value={every} onChange={(e) => setEvery(e.target.value)} disabled={locked} />
          </div>
        </CardContent>
      </Card>
      {REMINDER_BOOKS.map((book) => (
        <Card key={book}>
          <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
            <CardTitle>{REMINDER_BOOK_LABEL[book]}</CardTitle>
            <Switch aria-label={`Remind about ${REMINDER_BOOK_LABEL[book].toLowerCase()}`} checked={settings.books[book].on} onCheckedChange={(on) => changeBook(book, { on })} disabled={locked} />
          </CardHeader>
          {settings.books[book].on && (
            <CardContent className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <div className="flex items-center gap-1.5">
                  <Label htmlFor={`reminders-days-${book}`}>Remind Before (days)</Label>
                  <InfoTip label="About reminder days">
                    Days before the due date, separated by commas: 60, 30, 7 reminds three times.
                    {book === 'licence' ? ' A licence whose renewal has been applied for in time is left out.' : ''}
                  </InfoTip>
                </div>
                <Input id={`reminders-days-${book}`} value={days[book]} onChange={(e) => setDays((d) => ({ ...d, [book]: e.target.value }))} disabled={locked} inputMode="numeric" autoComplete="off" />
              </div>
              <div className="min-w-0 space-y-2">
                <Label>People to Remind</Label>
                <HrMultiPicker
                  options={options}
                  value={settings.books[book].userIds}
                  onChange={(userIds) => changeBook(book, { userIds })}
                  placeholder="Add a person"
                  emptyText="Nobody chosen."
                  disabled={locked}
                />
              </div>
            </CardContent>
          )}
        </Card>
      ))}
    </div>
  );
}
