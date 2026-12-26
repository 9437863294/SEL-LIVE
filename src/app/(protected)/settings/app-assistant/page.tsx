'use client';

/**
 * Settings › App Assistant — who has it, AI answers on or off, how many questions a person may ask in a
 * day, what to say about pages somebody cannot open, and the company's own notes for the answers. For
 * those who have it, finding a page by its name is always on: it runs in the browser and costs nothing.
 */

import { useEffect, useState } from 'react';
import { Loader2, RotateCcw, Save, Sparkles } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { InfoTip } from '@/components/shared/info-tip';
import { Checkbox } from '@/components/ui/checkbox';
import { SettingsAccessDenied, SettingsNotice, SettingsPage, SettingsPageSkeleton, SettingsSection, SwitchRow } from '@/components/settings/settings-ui';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useBackNavigation } from '@/hooks/use-back-navigation';
import { useToast } from '@/hooks/use-toast';
import { APP_ASSISTANT_RESOURCE, ASSISTANT_AUDIENCES, DAILY_LIMIT_MAX, NOTES_MAX, type AppAssistantSettings, type AssistantAudience } from '@/lib/app-guide/assistant';
import { fetchAssistantSettings, saveAssistantSettings } from '@/lib/app-guide/assistant-client';

const TITLE = 'App Assistant';

const AUDIENCE_LABELS: Record<AssistantAudience, string> = {
  off: 'No one (switched off)',
  managers: 'Only people who manage it',
  everyone: 'Everyone',
};

export default function AppAssistantSettingsPage() {
  const back = useBackNavigation('/settings');
  const { toast } = useToast();
  const { can } = useAuthorization();
  const canEdit = can('Edit', APP_ASSISTANT_RESOURCE);
  const canView = canEdit || can('View', APP_ASSISTANT_RESOURCE);

  const [saved, setSaved] = useState<AppAssistantSettings | null>(null);
  const [draft, setDraft] = useState<AppAssistantSettings | null>(null);
  // Text, so the field can be cleared while typing; the number is read from it.
  const [limitText, setLimitText] = useState('');
  const [configured, setConfigured] = useState(true);
  const [modules, setModules] = useState<{ key: string; name: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const show = (settings: AppAssistantSettings) => {
    setSaved(settings);
    setDraft(settings);
    setLimitText(String(settings.dailyLimit));
  };

  useEffect(() => {
    if (!canView) return;
    let live = true;
    fetchAssistantSettings()
      .then((reply) => {
        if (!live) return;
        show(reply.settings);
        setConfigured(reply.configured);
        setModules(reply.modules);
      })
      .catch((reason) => {
        if (live) setError(reason instanceof Error ? reason.message : 'The settings could not be loaded.');
      });
    return () => {
      live = false;
    };
  }, [canView]);

  if (!canView) return <SettingsAccessDenied title={TITLE} icon={Sparkles} />;

  const header = <PageHeader title={TITLE} icon={Sparkles} backHref={back.href} backLabel={back.label} onBackClick={back.onClick} />;
  if (error) {
    return (
      <SettingsPage>
        {header}
        <SettingsNotice tone="danger" title="The App Assistant settings did not load">{error}</SettingsNotice>
      </SettingsPage>
    );
  }
  if (!saved || !draft) return <SettingsPageSkeleton />;

  const limit = Number(limitText);
  const limitValid = limitText.trim() !== '' && Number.isInteger(limit) && limit >= 1 && limit <= DAILY_LIMIT_MAX;
  // With AI answers off the limit is not asked for, so a half-typed one must not hold up Save.
  const limitProblem = draft.aiAnswers && !limitValid;
  const locked = !canEdit || saving;
  const next: AppAssistantSettings = { ...draft, dailyLimit: limitValid ? limit : draft.dailyLimit, notes: draft.notes.trim() };
  const dirty = JSON.stringify(next) !== JSON.stringify(saved) || limitText !== String(saved.dailyLimit);
  const change = (part: Partial<AppAssistantSettings>) => setDraft({ ...draft, ...part });

  const save = async () => {
    if (!canEdit || limitProblem) return;
    setSaving(true);
    try {
      const reply = await saveAssistantSettings(next);
      show(reply.settings);
      setConfigured(reply.configured);
      toast({ title: 'App Assistant settings saved' });
    } catch (reason) {
      toast({ title: 'Not saved', description: reason instanceof Error ? reason.message : 'Try again.', variant: 'destructive' });
    }
    setSaving(false);
  };

  return (
    <SettingsPage>
      {header}

      {!configured && (
        <SettingsNotice tone="warning" title="AI answers are not available on this server">
          The Claude API key is missing. Finding a page by its name still works.
        </SettingsNotice>
      )}

      <SettingsSection
        title="Answers"
        icon={Sparkles}
        footer={
          canEdit ? (
            <>
              {dirty && (
                <Button variant="ghost" onClick={() => show(saved)} disabled={saving}>
                  <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
                  Undo
                </Button>
              )}
              <Button onClick={() => void save()} disabled={saving || !dirty || limitProblem}>
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="mr-2 h-4 w-4" aria-hidden="true" />}
                Save
              </Button>
            </>
          ) : undefined
        }
      >
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <Label htmlFor="assistant-audience">Who can use it</Label>
            <InfoTip label="About who can use it">
              Its button is in the top bar only for the people chosen here. Those who manage it are people whose role has the App
              Assistant permission, so you can try it before everyone gets it.
            </InfoTip>
          </div>
          <Select value={draft.availableTo} onValueChange={(availableTo) => change({ availableTo: availableTo as AssistantAudience })} disabled={locked}>
            <SelectTrigger id="assistant-audience" className="w-full sm:w-72">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ASSISTANT_AUDIENCES.map((audience) => (
                <SelectItem key={audience} value={audience}>
                  {AUDIENCE_LABELS[audience]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <SwitchRow
          label="AI answers"
          description="People can ask questions in their own words. Each question is paid Claude use. When off, the assistant only finds pages by name."
          checked={draft.aiAnswers}
          onCheckedChange={(aiAnswers) => change({ aiAnswers })}
          disabled={locked}
        />
        <SwitchRow
          label="Answer from records"
          description="Looks up dues, payments, status and other records to answer, only those the person can already open. What it finds is sent to Claude to write the answer. When off, it only says where things are."
          checked={draft.readRecords}
          onCheckedChange={(readRecords) => change({ readRecords })}
          disabled={locked || !draft.aiAnswers}
        />

        {modules.length > 0 && (
          <fieldset className="space-y-2" disabled={locked || !draft.aiAnswers || !draft.readRecords}>
            <legend className="flex items-center gap-1.5 text-sm font-medium">
              Modules it may read
              <InfoTip label="About the modules">
                Untick a module to keep its records out of every answer, for everyone. Pay, bank account numbers, identity numbers, phone
                numbers, mail and chat are never read from any module.
              </InfoTip>
            </legend>
            <div className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
              {modules.map((entry) => {
                const allowed = !draft.closedModules.includes(entry.key);
                return (
                  <label key={entry.key} className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm has-[:disabled]:cursor-default has-[:disabled]:opacity-60">
                    <Checkbox
                      checked={allowed}
                      onCheckedChange={(checked) =>
                        change({ closedModules: checked === true ? draft.closedModules.filter((key) => key !== entry.key) : [...draft.closedModules, entry.key].sort() })
                      }
                    />
                    {entry.name}
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}

        <SwitchRow
          label="Name pages people cannot open"
          description="The answer says which module and page it is and that they need access. When off, such pages are never mentioned."
          checked={draft.nameLockedPages}
          onCheckedChange={(nameLockedPages) => change({ nameLockedPages })}
          disabled={locked || !draft.aiAnswers}
        />

        <div className="space-y-1.5">
          <Label htmlFor="assistant-limit">Questions per person per day</Label>
          <Input
            id="assistant-limit"
            type="number"
            inputMode="numeric"
            min={1}
            max={DAILY_LIMIT_MAX}
            step={1}
            value={limitText}
            onChange={(event) => setLimitText(event.target.value)}
            disabled={locked || !draft.aiAnswers}
            aria-invalid={limitProblem}
            aria-describedby={limitProblem ? 'assistant-limit-problem' : undefined}
            className="w-28 text-center text-base font-semibold tabular-nums"
          />
          {limitProblem && (
            <p id="assistant-limit-problem" className="text-xs font-medium text-danger">
              Enter a whole number from 1 to {DAILY_LIMIT_MAX}.
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <Label htmlFor="assistant-notes">Company notes</Label>
            <InfoTip label="About company notes">
              Used in the answers beside the list of pages: which module the company uses for what, who to ask, local names for
              things. Everyone can be told what is written here, so leave out anything private.
            </InfoTip>
          </div>
          <Textarea
            id="assistant-notes"
            value={draft.notes}
            onChange={(event) => change({ notes: event.target.value })}
            maxLength={NOTES_MAX}
            rows={7}
            disabled={locked || !draft.aiAnswers}
            placeholder="For example: Petty cash for sites is raised in Site Fund Request. For access, ask the IT desk."
          />
          <p className="text-right text-xs tabular-nums text-muted-foreground">
            {draft.notes.length} / {NOTES_MAX}
          </p>
        </div>

        {!canEdit && <SettingsNotice>Your role can see these settings but not change them (App Assistant › Edit).</SettingsNotice>}
      </SettingsSection>
    </SettingsPage>
  );
}
