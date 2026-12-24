'use client';

import { useEffect, useState, type ReactNode } from 'react';
import {
  BellRing,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Copy,
  ExternalLink,
  ListChecks,
  Loader2,
  Lock,
  Mail,
  MessageCircle,
  RefreshCw,
  Send,
  Unlock,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { InfoTip } from '@/components/shared/info-tip';
import { useCompanyProfile } from '@/hooks/use-company-profile';
import { useToast } from '@/hooks/use-toast';
import { hrApi } from '@/lib/hr-api-client';
import { useHrCtcBasis } from '@/lib/hr-ctc-basis-store';
import { fillAutomationTokens, type ScreeningInvite } from '@/lib/hr-recruitment-automation';
import type { Candidate, CandidateApplication, HrRequirement, HrSettings } from '@/lib/hr-requirement';
import {
  screeningAnswerText,
  screeningDate,
  screeningDialogPrefill,
  screeningExpiry,
  screeningInviteState,
  screeningPageUrl,
  screeningStatusLabel,
  screeningTokenValues,
  screeningWhatsappText,
  whatsappNumber,
  type ScreeningInviteState,
} from '@/lib/hr-screening';
import { cn } from '@/lib/utils';
import {
  HR_DIALOG_FIELD,
  HR_DIALOG_PRIMARY,
  HrDialogAsideCard,
  HrDialogHint,
  HrDialogProfile,
  HrDialogSection,
  HrGlanceRow,
  HrThemedDialog,
  hrChoiceCardClass,
} from './hr-dialog-kit';
import { SensitiveCtc } from './hr-ui';
import { useHrPermissions } from './use-hr-config';

/**
 * Screening without calling, HR's side (src/lib/hr-screening.ts): the status chip on a pipeline card,
 * the card's Screening menu, the "Send screening form" dialog and the "Screening answers" dialog.
 *
 * The lists draw each row twice (phone card and desktop row), so the dialogs are mounted once, outside
 * the cells, by `useScreeningDialogs`; the cells only hold the chip and the menu, which open them by id.
 */

type Channel = 'email' | 'whatsapp';

interface LinkReply {
  invite: ScreeningInvite | null;
  url: string | null;
  whatsappApi?: boolean;
  emailSent?: boolean;
  emailTo?: string;
  emailError?: string;
  whatsappSent?: boolean;
  whatsappError?: string;
  whatsappUrl?: string;
  delivered?: boolean;
}

/* ── whether the server sends WhatsApp itself ─────────────────────────────────────────────────── */

let whatsappStatus: { at: number; promise: Promise<boolean> } | null = null;

/** `GET /api/hr/screening/link` for a minute: the WhatsApp Business API is set up on the server. */
function loadWhatsappApi(): Promise<boolean> {
  if (whatsappStatus && Date.now() - whatsappStatus.at < 60_000) return whatsappStatus.promise;
  const promise = hrApi<{ whatsappApi?: boolean }>('/api/hr/screening/link')
    .then(reply => reply.whatsappApi === true)
    .catch(() => false);
  whatsappStatus = { at: Date.now(), promise };
  return promise;
}

/** Null while it loads. */
export function useWhatsappApiStatus(): boolean | null {
  const [value, setValue] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void loadWhatsappApi().then(result => {
      if (live) setValue(result);
    });
    return () => {
      live = false;
    };
  }, []);
  return value;
}

/* ── small pieces ─────────────────────────────────────────────────────────────────────────────── */

const STATE_TONES: Record<string, [string, string]> = {
  'Link ready': ['#f0f3f5', '#596781'],
  Sent: ['#e5f0ff', '#3167ae'],
  Opened: ['#fff0da', '#9b641b'],
  Answered: ['#e0f5ed', '#14785e'],
  Expired: ['#fce6ef', '#a43d69'],
  Closed: ['#f0f3f5', '#647782'],
};

const shortDateTime = (value: string | null | undefined) => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
};

/** The page's address as the server builds it (NEXT_PUBLIC_APP_URL, else this site). */
const pageUrlOf = (token: string) =>
  screeningPageUrl(process.env.NEXT_PUBLIC_APP_URL || (typeof window === 'undefined' ? '' : window.location.origin), token);

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** "Sent", "Opened", "Answered", "Expired" — nothing for an application without a link. */
export function ScreeningStatusChip({
  application,
  onClick,
  className,
}: {
  application: Pick<CandidateApplication, 'screeningInvite' | 'screeningAnswers' | 'candidateName'>;
  onClick?: () => void;
  className?: string;
}) {
  const invite = application.screeningInvite;
  if (!invite?.token && !application.screeningAnswers) return null;
  const label = application.screeningAnswers && !invite?.token ? 'Answered' : screeningStatusLabel(invite);
  const [tint, ink] = STATE_TONES[label] ?? STATE_TONES['Link ready'];
  const classes = cn('inline-flex items-center gap-1 whitespace-nowrap rounded-md px-[7px] py-[3px] text-[11px] font-medium', className);
  const content = (
    <>
      <ClipboardList className="h-3 w-3" aria-hidden="true" />
      {label === 'Answered' ? 'Screening answered' : `Screening ${label.toLowerCase()}`}
    </>
  );
  if (!onClick) {
    return (
      <span className={classes} style={{ background: tint, color: ink }}>
        {content}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(classes, 'hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ac95ef]')}
      style={{ background: tint, color: ink }}
      title={label === 'Answered' ? 'View the screening answers' : 'Screening form'}
    >
      {content}
    </button>
  );
}

/** The card's Screening menu: send or remind, the answers, and HR's own screening record. */
export function ScreeningActionsMenu({
  application,
  enabled,
  canScreen,
  onSend,
  onAnswers,
  onRecord,
  className,
}: {
  application: CandidateApplication;
  enabled: boolean;
  canScreen: boolean;
  onSend: (application: CandidateApplication) => void;
  onAnswers: (application: CandidateApplication) => void;
  onRecord?: (application: CandidateApplication) => void;
  className?: string;
}) {
  const state = screeningInviteState(application.screeningInvite);
  const hasAnswers = Boolean(application.screeningAnswers?.answers?.length);
  const canSend = enabled && canScreen;
  const canRecord = Boolean(onRecord) && canScreen && hasAnswers && !application.screening && (application.stage === 'NEW' || application.stage === 'SCREENING');
  if (!canSend && !hasAnswers) return null;
  const sendLabel =
    state === 'none'
      ? 'Send screening form'
      : state === 'open'
        ? application.screeningInvite?.lastSentAt
          ? 'Remind or resend'
          : 'Send screening form'
        : state === 'submitted'
          ? 'Screening link'
          : 'Send a new link';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={cn('h-8 w-8 shrink-0 rounded-[9px] p-0 text-[#45465e]', className)}
          aria-label={`Screening form for ${application.candidateName}`}
          title="Screening form"
        >
          <ClipboardList className="h-3.5 w-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56 p-1.5">
        <DropdownMenuLabel className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          Screening · {screeningStatusLabel(application.screeningInvite)}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {canSend && (
          <DropdownMenuItem className="gap-2 text-xs" onClick={() => onSend(application)}>
            <Send className="h-3.5 w-3.5" /> {sendLabel}
          </DropdownMenuItem>
        )}
        {hasAnswers && (
          <DropdownMenuItem className="gap-2 text-xs" onClick={() => onAnswers(application)}>
            <ClipboardCheck className="h-3.5 w-3.5" /> Screening answers
          </DropdownMenuItem>
        )}
        {canRecord && onRecord && (
          <DropdownMenuItem className="gap-2 text-xs" onClick={() => onRecord(application)}>
            <ListChecks className="h-3.5 w-3.5" /> Record screening
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The pipeline's screening chip, menu and dialogs. Call once per list; put `menu(application)` and
 * `chip(application)` in the cells and `dialogs` once outside them.
 */
export function useScreeningDialogs({
  applications,
  candidates,
  requirements,
  settings,
  onRecordScreening,
}: {
  applications: CandidateApplication[];
  candidates: Candidate[];
  requirements: HrRequirement[];
  settings: HrSettings;
  /** Opens HR's own Screen dialog for the application (prefilled from the answers). */
  onRecordScreening?: (application: CandidateApplication) => void;
}) {
  const permissions = useHrPermissions();
  const [sendId, setSendId] = useState<string | null>(null);
  const [answersId, setAnswersId] = useState<string | null>(null);
  const enabled = settings.screening?.enabled !== false;
  const canScreen = permissions.can('Screen', 'Pipeline');
  const sendFor = sendId ? applications.find(row => row.id === sendId) ?? null : null;
  const answersFor = answersId ? applications.find(row => row.id === answersId) ?? null : null;

  const menu = (application: CandidateApplication, className?: string): ReactNode => (
    <ScreeningActionsMenu
      application={application}
      enabled={enabled}
      canScreen={canScreen}
      onSend={row => setSendId(row.id)}
      onAnswers={row => setAnswersId(row.id)}
      onRecord={onRecordScreening}
      className={className}
    />
  );
  const chip = (application: CandidateApplication): ReactNode => (
    <ScreeningStatusChip
      application={application}
      onClick={
        application.screeningAnswers
          ? () => setAnswersId(application.id)
          : enabled && canScreen
            ? () => setSendId(application.id)
            : undefined
      }
    />
  );
  const dialogs = (
    <>
      {sendFor && (
        <SendScreeningLinkDialog
          application={sendFor}
          candidate={candidates.find(row => row.id === sendFor.candidateId) ?? null}
          requirement={requirements.find(row => row.id === sendFor.requirementId) ?? null}
          settings={settings}
          onClose={() => setSendId(null)}
          onShowAnswers={() => {
            setSendId(null);
            setAnswersId(sendFor.id);
          }}
        />
      )}
      {answersFor && (
        <ScreeningAnswersDialog
          application={answersFor}
          onClose={() => setAnswersId(null)}
          onRecordScreening={
            onRecordScreening && canScreen && !answersFor.screening && (answersFor.stage === 'NEW' || answersFor.stage === 'SCREENING')
              ? () => {
                  setAnswersId(null);
                  onRecordScreening(answersFor);
                }
              : undefined
          }
        />
      )}
    </>
  );
  return { menu, chip, dialogs };
}

/* ── Send screening form ──────────────────────────────────────────────────────────────────────── */

export function SendScreeningLinkDialog({
  application,
  candidate,
  requirement,
  settings,
  onClose,
  onShowAnswers,
}: {
  application: CandidateApplication;
  candidate: Candidate | null;
  requirement: HrRequirement | null;
  settings: HrSettings;
  onClose: () => void;
  onShowAnswers?: () => void;
}) {
  const { toast } = useToast();
  const { profile } = useCompanyProfile();
  const whatsappApi = useWhatsappApiStatus();
  const screening = settings.screening;
  const invite = application.screeningInvite ?? null;
  const state: ScreeningInviteState = screeningInviteState(invite);
  const email = (candidate?.email || '').trim();
  const mobile = candidate?.mobile || application.candidateMobile || '';
  const emailUsable = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const mobileUsable = Boolean(whatsappNumber(mobile));
  const emailAllowed = screening.email;
  const whatsappAllowed = screening.whatsapp;

  const [channels, setChannels] = useState<Channel[]>(() => {
    const start: Channel[] = [];
    if (emailAllowed && emailUsable) start.push('email');
    if (whatsappAllowed && mobileUsable && !start.length) start.push('whatsapp');
    return start;
  });
  const [message, setMessage] = useState(screening.emailMessage);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<LinkReply | null>(null);

  const sentBefore = state === 'open' && Boolean(invite?.lastSentAt);
  const designation = application.designation || requirement?.designation || '';
  const url = result?.url || (invite?.token ? pageUrlOf(invite.token) : '');
  const values = screeningTokenValues({
    candidateName: candidate?.name || application.candidateName,
    designation,
    companyName: profile.legalName,
    url: url && state === 'open' ? url : '(the link)',
    expiresAt: state === 'open' ? invite?.expiresAt : screeningExpiry(screening.linkValidityDays),
  });
  const subject = fillAutomationTokens(screening.emailSubject, values);
  const whatsappText = screeningWhatsappText(sentBefore ? `Reminder: ${screening.whatsappMessage}` : screening.whatsappMessage, values);

  const toggle = (channel: Channel, on: boolean) =>
    setChannels(current => (on ? Array.from(new Set([...current, channel])) : current.filter(entry => entry !== channel)));

  const call = async (action: string, body: Record<string, unknown> = {}, label: string = action): Promise<LinkReply | null> => {
    setBusy(label);
    try {
      return await hrApi<LinkReply>('/api/hr/screening/link', {
        body: { applicationId: application.id, action, ...body },
        fallback: 'The screening link could not be changed.',
      });
    } catch (error) {
      toast({ title: 'That did not work', description: error instanceof Error ? error.message : 'Something went wrong.', variant: 'destructive' });
      return null;
    } finally {
      setBusy(null);
    }
  };

  const send = async () => {
    if (!channels.length) return;
    const reply = await call(sentBefore ? 'remind' : 'send', {
      via: channels,
      ...(message.trim() && message.trim() !== screening.emailMessage.trim() ? { message: message.trim() } : {}),
    });
    if (!reply) return;
    setResult(reply);
    const parts = [
      reply.emailSent ? `Emailed to ${reply.emailTo}` : '',
      reply.whatsappSent ? 'sent on WhatsApp' : '',
      channels.includes('whatsapp') && !reply.whatsappSent && reply.whatsappUrl ? 'open WhatsApp to send the message' : '',
    ].filter(Boolean);
    if (reply.emailError || reply.whatsappError) {
      toast({
        title: parts.length ? 'Partly sent' : 'Not sent',
        description: [reply.emailError, reply.whatsappError].filter(Boolean).join(' '),
        variant: parts.length ? undefined : 'destructive',
      });
    } else {
      toast({ title: sentBefore ? 'Reminder sent' : 'Screening form sent', description: parts.join('; ') || 'The link is ready.' });
    }
  };

  const copyLink = async () => {
    let link = state === 'open' && invite?.token ? pageUrlOf(invite.token) : '';
    if (!link) {
      // No open link yet: make one, marked as shared by HR.
      const reply = await call('send', { via: ['link'] }, 'copy');
      if (!reply?.url) return;
      setResult(reply);
      link = reply.url;
    }
    const copied = await copyText(link);
    toast({ title: copied ? 'Link copied' : 'Copy the link below', description: copied ? 'Paste it into your message to the candidate.' : link });
    if (!copied) setResult(current => ({ ...(current ?? { invite }), url: link }));
  };

  const manage = async (action: 'close' | 'reopen' | 'regenerate') => {
    const reply = await call(action);
    if (!reply) return;
    setResult(action === 'regenerate' ? { ...reply } : null);
    toast({
      title: action === 'close' ? 'Link closed' : action === 'reopen' ? 'Link reopened' : 'New link made',
      description:
        action === 'regenerate'
          ? 'The old address no longer works. Send the new one to the candidate.'
          : action === 'close'
            ? 'The candidate can no longer answer on it.'
            : 'The candidate can answer again until it expires.',
    });
  };

  const channelCard = (channel: Channel) => {
    const allowed = channel === 'email' ? emailAllowed : whatsappAllowed;
    const usable = channel === 'email' ? emailUsable : true;
    const on = channels.includes(channel);
    const Icon = channel === 'email' ? Mail : MessageCircle;
    const detail =
      channel === 'email'
        ? emailUsable
          ? email
          : 'No email on the candidate’s record'
        : mobile
          ? `${mobile}${mobileUsable ? '' : ' (WhatsApp may not reach it)'}`
          : 'No mobile on record: you pick the chat in WhatsApp';
    const how =
      channel === 'email'
        ? 'Designed email with an “Answer the questions” button.'
        : whatsappApi
          ? 'Sent by the company’s WhatsApp Business number.'
          : 'Opens WhatsApp with the message ready; you press Send.';
    if (!allowed) return null;
    return (
      <label key={channel} className={cn(hrChoiceCardClass(on), 'flex cursor-pointer items-start gap-2.5', !usable && 'cursor-not-allowed opacity-60')}>
        <Checkbox checked={on} disabled={!usable || busy !== null} onCheckedChange={value => toggle(channel, value === true)} className="mt-0.5" />
        <span className="min-w-0">
          <span className="flex items-center gap-1.5 text-sm font-semibold text-[#25263e]">
            <Icon className="h-4 w-4" /> {channel === 'email' ? 'Email' : 'WhatsApp'}
          </span>
          <span className="block truncate text-xs text-[#656980]">{detail}</span>
          <span className="block text-[11px] text-[#777c91]">{how}</span>
        </span>
      </label>
    );
  };

  const primaryLabel = sentBefore ? 'Send reminder' : 'Send';
  const footer =
    state === 'submitted'
      ? 'The candidate has answered. A new link asks again; their answers are replaced when they answer it.'
      : !emailAllowed && !whatsappAllowed
        ? 'Email and WhatsApp are both off in HR Settings › AI & automation. Copy the link instead.'
        : channels.length
          ? `${sentBefore ? 'Reminds' : 'Sends to'} ${application.candidateName} by ${channels.map(channel => (channel === 'email' ? 'email' : 'WhatsApp')).join(' and ')}.`
          : 'Choose how to send it.';

  return (
    <HrThemedDialog
      open
      onOpenChange={open => !open && onClose()}
      eyebrow="PEOPLE & CULTURE · SCREENING"
      title={state === 'submitted' ? 'Screening form answered' : sentBefore ? 'Remind about the screening form' : 'Send the screening form'}
      subtitle={`${application.candidateName}${designation ? ` · ${designation}` : ''} answers a short form online — no call, no login.`}
      size="lg"
      preventClose={busy !== null}
      message={footer}
      messageTone={state !== 'submitted' && !channels.length && (emailAllowed || whatsappAllowed) ? 'warn' : 'muted'}
      onSubmit={() => {
        if (busy || state === 'submitted' || !channels.length) return;
        void send();
      }}
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy !== null}>
            Close
          </Button>
          {state !== 'submitted' && (emailAllowed || whatsappAllowed) && (
            <Button type="submit" disabled={!channels.length || busy !== null} className={cn('gap-1.5', HR_DIALOG_PRIMARY)}>
              {busy === 'send' || busy === 'remind' ? <Loader2 className="h-4 w-4 animate-spin" /> : sentBefore ? <BellRing className="h-4 w-4" /> : <Send className="h-4 w-4" />}
              {primaryLabel}
            </Button>
          )}
        </>
      }
      aside={
        <>
          <HrDialogProfile name={candidate?.name || application.candidateName} line={designation} placeholder="Candidate" />
          <HrDialogAsideCard title="Screening link">
            <HrGlanceRow label="Status" value={screeningStatusLabel(invite)} />
            <HrGlanceRow label="Questions" value={invite?.questions?.length ? String(invite.questions.length) : ''} />
            <HrGlanceRow
              label="Sent by"
              value={(invite?.sentVia || []).map(via => (via === 'email' ? 'Email' : via === 'whatsapp' ? 'WhatsApp' : 'Shared link')).join(', ')}
            />
            <HrGlanceRow label="Last sent" value={shortDateTime(invite?.lastSentAt)} />
            <HrGlanceRow label="Reminders" value={invite?.remindersSent ? `${invite.remindersSent}${invite.lastReminderAt ? ` · last ${shortDateTime(invite.lastReminderAt)}` : ''}` : ''} />
            <HrGlanceRow label="Open until" value={invite?.expiresAt ? screeningDate(invite.expiresAt) : ''} />
            {invite?.submittedAt && <HrGlanceRow label="Answered" value={shortDateTime(invite.submittedAt)} />}
          </HrDialogAsideCard>
        </>
      }
    >
      {state === 'submitted' && (
        <HrDialogSection tone="mint" icon={CheckCircle2} title="The candidate has answered" columns={1}>
          <p className="text-sm text-[#59536e]">
            {application.candidateName} sent their answers on {shortDateTime(invite?.submittedAt)}.
          </p>
          {onShowAnswers && (
            <div>
              <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={onShowAnswers}>
                <ClipboardCheck className="h-3.5 w-3.5" /> View the answers
              </Button>
            </div>
          )}
        </HrDialogSection>
      )}

      {state !== 'submitted' && (emailAllowed || whatsappAllowed) && (
        <HrDialogSection
          tone="blue"
          icon={Send}
          title={sentBefore ? 'Remind by' : 'Send by'}
          tip="Channels are switched on in HR Settings › AI & automation. WhatsApp sends by itself only when the WhatsApp Business API is set up on the server; otherwise it opens WhatsApp with the message ready."
        >
          {channelCard('email')}
          {channelCard('whatsapp')}
        </HrDialogSection>
      )}

      {state !== 'submitted' && (emailAllowed || whatsappAllowed) && (
        <HrDialogSection tone="violet" icon={Mail} title="Message" columns={1} tip="The wording comes from HR Settings › Screening. Changing the email here changes it for this send only.">
          {emailAllowed && channels.includes('email') && (
            <>
              <div className="min-w-0">
                <Label className="text-xs">Email subject</Label>
                <p className="mt-1 truncate rounded-[9px] border border-[#e0e2eb] bg-[#f4f4f9] px-3 py-2 text-sm text-[#25263e]">
                  {sentBefore ? `Reminder: ${subject}` : subject}
                </p>
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1">
                  <Label htmlFor="screening-email-message" className="text-xs">
                    Email message
                  </Label>
                  <InfoTip label="About the email message">
                    Fill-ins: {'{candidate}'} {'{designation}'} {'{company}'} {'{expiry}'}. The “Answer the questions” button and the link are added below the message.
                  </InfoTip>
                </div>
                <Textarea
                  id="screening-email-message"
                  rows={6}
                  value={message}
                  onChange={event => setMessage(event.target.value)}
                  className={cn(HR_DIALOG_FIELD, 'mt-1')}
                />
              </div>
            </>
          )}
          {whatsappAllowed && channels.includes('whatsapp') && (
            <div className="min-w-0">
              <Label className="text-xs">WhatsApp message</Label>
              <p className="mt-1 whitespace-pre-line rounded-[12px] border border-[#cfe9df] bg-[#effaf4] px-3 py-2 text-sm text-[#1f4d3c]">{whatsappText}</p>
            </div>
          )}
          {!channels.length && <p className="text-xs text-[#777c91]">Choose email or WhatsApp above to see the message.</p>}
        </HrDialogSection>
      )}

      {result && (result.url || result.whatsappUrl || result.emailError || result.whatsappError) && (
        <HrDialogSection tone="mint" icon={CheckCircle2} title="Result" columns={1}>
          {result.emailSent && <p className="text-sm text-[#14785e]">Email sent to {result.emailTo}.</p>}
          {result.emailError && <p className="text-sm text-[#b42318]">Email not sent: {result.emailError}</p>}
          {result.whatsappSent && <p className="text-sm text-[#14785e]">Sent on WhatsApp.</p>}
          {result.whatsappError && <p className="text-sm text-[#b42318]">{result.whatsappError}</p>}
          {result.whatsappUrl && !result.whatsappSent && (
            <div>
              <Button asChild size="sm" className="gap-1.5 bg-[#1f9d55] text-white hover:bg-[#188046]">
                <a href={result.whatsappUrl} target="_blank" rel="noopener noreferrer">
                  <MessageCircle className="h-4 w-4" /> Open WhatsApp to send <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </Button>
            </div>
          )}
          {result.url && (
            <div className="min-w-0">
              <Label className="text-xs">The candidate’s link</Label>
              <p className="mt-1 break-all rounded-[9px] border border-[#e0e2eb] bg-white px-3 py-2 font-mono text-xs text-[#25263e]">{result.url}</p>
            </div>
          )}
        </HrDialogSection>
      )}

      <HrDialogSection
        tone="aqua"
        icon={ClipboardList}
        title="Link"
        columns={1}
        tip={`The link stays open for ${screening.linkValidityDays} day${screening.linkValidityDays === 1 ? '' : 's'} (HR Settings › Screening) and asks the questions as they were when it was made. A new link uses the requirement’s current questions; the old address stops working.`}
      >
        <div className="flex flex-wrap gap-2">
          {state !== 'submitted' && (
            <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={busy !== null} onClick={() => void copyLink()}>
              {busy === 'copy' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Copy className="h-3.5 w-3.5" />} Copy link
            </Button>
          )}
          {state === 'open' && (
            <Button type="button" variant="outline" size="sm" className="gap-1.5 text-rose-700" disabled={busy !== null} onClick={() => void manage('close')}>
              {busy === 'close' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Lock className="h-3.5 w-3.5" />} Close link
            </Button>
          )}
          {(state === 'closed' || state === 'expired') && (
            <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={busy !== null} onClick={() => void manage('reopen')}>
              {busy === 'reopen' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Unlock className="h-3.5 w-3.5" />} Reopen
            </Button>
          )}
          {state !== 'none' && (
            <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={busy !== null} onClick={() => void manage('regenerate')}>
              {busy === 'regenerate' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} New link
            </Button>
          )}
        </div>
        {invite?.emailError && !result && <p className="text-xs text-[#b42318]">The last email failed: {invite.emailError}</p>}
      </HrDialogSection>
    </HrThemedDialog>
  );
}

/* ── Screening answers ────────────────────────────────────────────────────────────────────────── */

export function ScreeningAnswersDialog({
  application,
  onClose,
  onRecordScreening,
}: {
  application: CandidateApplication;
  onClose: () => void;
  /** Present when HR may record its own screening now. */
  onRecordScreening?: () => void;
}) {
  const permissions = useHrPermissions();
  const basis = useHrCtcBasis();
  const answers = application.screeningAnswers;
  const invite = application.screeningInvite;
  return (
    <HrThemedDialog
      open
      onOpenChange={open => !open && onClose()}
      eyebrow="PEOPLE & CULTURE · SCREENING"
      title="Screening answers"
      subtitle={`${application.candidateName}${application.designation ? ` · ${application.designation}` : ''}`}
      size="lg"
      message={answers ? `Answered ${shortDateTime(answers.submittedAt)}` : 'No answers yet.'}
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
          {onRecordScreening && answers && (
            <Button type="button" className={cn('gap-1.5', HR_DIALOG_PRIMARY)} onClick={onRecordScreening}>
              <ListChecks className="h-4 w-4" /> Record screening
            </Button>
          )}
        </>
      }
      aside={
        <>
          <HrDialogProfile name={application.candidateName} line={application.designation} placeholder="Candidate" />
          <HrDialogAsideCard title="At a glance">
            <HrGlanceRow label="Answered" value={answers ? shortDateTime(answers.submittedAt) : ''} />
            <HrGlanceRow label="Questions" value={answers ? String(answers.answers.length) : invite?.questions?.length ? String(invite.questions.length) : ''} />
            <HrGlanceRow label="Link" value={screeningStatusLabel(invite)} />
            <HrGlanceRow label="Sent by" value={(invite?.sentVia || []).map(via => (via === 'email' ? 'Email' : via === 'whatsapp' ? 'WhatsApp' : 'Shared link')).join(', ')} />
          </HrDialogAsideCard>
          {onRecordScreening && answers && (
            <HrDialogHint title="Your screening record">Record screening opens HR’s own Screen form, filled from these answers where it was empty. The decision stays yours.</HrDialogHint>
          )}
        </>
      }
    >
      <HrDialogSection tone="mint" icon={ClipboardCheck} title="What the candidate answered" columns={1}>
        {!answers?.answers?.length ? (
          <p className="text-sm text-[#59536e]">The candidate has not answered yet.</p>
        ) : (
          <dl className="divide-y divide-[#eff0f5]">
            {answers.answers.map(answer => (
              <div key={answer.questionId} className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-2 sm:gap-4">
                <dt className="min-w-0 break-words text-xs text-[#656980]">{answer.question}</dt>
                <dd className="min-w-0 whitespace-pre-line break-words text-sm font-semibold text-[#25263e]">
                  {answer.type === 'amount' && typeof answer.value === 'number' ? (
                    <SensitiveCtc value={answer.value} canView={permissions.canViewSalary} exact />
                  ) : (
                    screeningAnswerText(answer, basis)
                  )}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </HrDialogSection>
    </HrThemedDialog>
  );
}

/* ── HR's own Screen dialog ───────────────────────────────────────────────────────────────────── */

/** The Screen dialog's starting values from the candidate's answers (CTC in the basis on screen). */
export const screeningFormStart = screeningDialogPrefill;

/** The Screen dialog's side note when some fields came from the candidate's answers. */
export function ScreeningAnswersHint({ submittedAt }: { submittedAt: string }) {
  return (
    <HrDialogHint title="From the candidate’s answers">
      Pay, notice, willingness, reason and availability were filled from the screening form the candidate answered on {shortDateTime(submittedAt)}. Check
      them before saving.
    </HrDialogHint>
  );
}
