'use client';

/**
 * Application Update Status › Settings.
 *
 *   Sensitive fields   personal fields shown as dots to viewers without "View Sensitive"
 *   Recount            drop the stored counts of a period so they are counted again from the trail
 *
 * Secrets (passwords, tokens, OTPs, keys) are not configurable: they are never stored at all.
 */

import { useEffect, useState } from 'react';
import { Loader2, RefreshCw, Save, SlidersHorizontal } from 'lucide-react';

import { InfoTip } from '@/components/shared/info-tip';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { auditGet, auditSend, type SettingsResponse } from '@/components/application-update-status/api';
import { useAuditRights } from '@/components/application-update-status/hooks';
import { AusHeader, AusSuspense } from '@/components/application-update-status/page-frame';
import { EmptyState, ErrorNotice, SectionTitle } from '@/components/application-update-status/ui';
import { normalizeSensitiveFields } from '@/lib/audit/audit-redact';
import { addDays, dayKeyOf, formatIstDateTime } from '@/lib/audit/audit-time';

function SettingsPage() {
  const { rights, loading: rightsLoading } = useAuditRights();
  const { toast } = useToast();
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  // Read once: the clock is not something a render may read.
  const [today] = useState(() => dayKeyOf(Date.now()));
  const [recountFrom, setRecountFrom] = useState(addDays(today, -6));
  const [recountTo, setRecountTo] = useState(addDays(today, -1));
  const [recounting, setRecounting] = useState(false);

  useEffect(() => {
    if (!rights.settingsView) return;
    let cancelled = false;
    auditGet<SettingsResponse>('/settings')
      .then((response) => {
        if (cancelled) return;
        setData(response);
        setText(response.settings.sensitiveFields.join('\n'));
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : 'Could not load the settings.'));
    return () => {
      cancelled = true;
    };
  }, [rights.settingsView]);

  if (!rightsLoading && !rights.settingsView) {
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <AusHeader title="Settings" icon={SlidersHorizontal} crumbs={[{ label: 'Settings' }]} />
        <EmptyState title="These settings need Application Update Status › Settings › View" />
      </div>
    );
  }

  const fields = normalizeSensitiveFields(text);
  const dirty = data !== null && fields.join('\n') !== data.settings.sensitiveFields.join('\n');

  const save = async () => {
    setSaving(true);
    try {
      const response = await auditSend<Pick<SettingsResponse, 'settings'>>('/settings', 'PUT', { sensitiveFields: fields });
      setData((prev) => (prev ? { ...prev, settings: response.settings } : prev));
      setText(response.settings.sensitiveFields.join('\n'));
      toast({ title: 'Saved', description: `${response.settings.sensitiveFields.length} sensitive fields.` });
    } catch (e) {
      toast({ title: 'Could not save', description: e instanceof Error ? e.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const recount = async () => {
    setRecounting(true);
    try {
      const response = await auditSend<{ days: number }>('/settings', 'POST', { action: 'recount', from: recountFrom, to: recountTo });
      toast({ title: 'Counts cleared', description: `${response.days} day${response.days === 1 ? '' : 's'} will be counted again when next opened.` });
    } catch (e) {
      toast({ title: 'Could not recount', description: e instanceof Error ? e.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setRecounting(false);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <AusHeader title="Settings" icon={SlidersHorizontal} crumbs={[{ label: 'Settings' }]} />
      {error ? <ErrorNotice message={error} /> : null}

      <Card className="min-w-0">
        <CardContent className="flex flex-col gap-3 p-4 sm:p-5">
          <SectionTitle info="Personal fields whose previous and new values show as dots to anyone without Change Details › View Sensitive — in lists, details and exports. One field name per line; nested fields match on their last part. Passwords, tokens, OTPs and keys are never stored, so they need no entry here.">
            Sensitive fields
          </SectionTitle>
          {!data ? (
            <Skeleton className="h-48 rounded-lg" />
          ) : (
            <>
              <label className="sr-only" htmlFor="aus-sensitive">
                Sensitive field names, one per line
              </label>
              <Textarea id="aus-sensitive" value={text} onChange={(e) => setText(e.target.value)} rows={10} className="font-mono text-xs" disabled={!rights.settingsEdit} />
              <div className="flex flex-wrap items-center gap-2">
                {rights.settingsEdit ? (
                  <>
                    <Button size="sm" onClick={() => void save()} disabled={!dirty || saving}>
                      {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Save className="mr-1.5 h-4 w-4" />}
                      Save
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setText(data.defaults.sensitiveFields.join('\n'))}>
                      Restore the default list
                    </Button>
                  </>
                ) : (
                  <span className="text-xs text-muted-foreground">Read-only: changing this needs Settings › Edit.</span>
                )}
                <span className="ml-auto text-xs text-muted-foreground">
                  {fields.length} fields
                  {data.settings.updatedAt ? ` · last changed ${formatIstDateTime(data.settings.updatedAt)}${data.settings.updatedByName ? ` by ${data.settings.updatedByName}` : ''}` : ' · the default list'}
                </span>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {rights.settingsEdit ? (
        <Card className="min-w-0">
          <CardContent className="flex flex-col gap-3 p-4 sm:p-5">
            <SectionTitle info="Each finished day is counted once and the counts are kept. Clearing a period's counts makes the next dashboard load count those days again from the audit trail — needed only after the way actions are classified changes.">
              Recount a period
            </SectionTitle>
            <div className="flex min-w-0 flex-wrap items-end gap-2">
              <div className="flex flex-col gap-1">
                <label htmlFor="aus-recount-from" className="text-xs font-medium text-muted-foreground">
                  From
                </label>
                <Input id="aus-recount-from" type="date" value={recountFrom} max={today} onChange={(e) => setRecountFrom(e.target.value)} className="h-9 w-[10rem]" />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="aus-recount-to" className="text-xs font-medium text-muted-foreground">
                  To
                </label>
                <Input id="aus-recount-to" type="date" value={recountTo} max={today} onChange={(e) => setRecountTo(e.target.value)} className="h-9 w-[10rem]" />
              </div>
              <Button size="sm" variant="outline" onClick={() => void recount()} disabled={recounting || !recountFrom || !recountTo}>
                {recounting ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1.5 h-4 w-4" />}
                Clear the counts
              </Button>
              <InfoTip label="What clearing does">Nothing in the audit trail itself changes; only the stored day totals are dropped.</InfoTip>
            </div>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

export default function ApplicationUpdateStatusSettingsPage() {
  return (
    <AusSuspense>
      <SettingsPage />
    </AusSuspense>
  );
}
