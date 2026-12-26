'use client';

/**
 * The App Assistant's drawer: type a page's name to jump to it, or ask a question and get an answer
 * with buttons to the pages it names. Finding a page is done here, from the guide and the person's own
 * permissions, so it is instant and works with AI switched off.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronRight, FileBarChart, FileSearch, FileText, Loader2, Maximize2, Minimize2, Plus, RotateCcw, SendHorizontal, Settings2, Sparkles, type LucideIcon } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { InfoTip } from '@/components/shared/info-tip';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { guideFor, searchGuide, type GuideLink } from '@/lib/app-guide/access';
import { QUESTION_MAX, starterQuestions } from '@/lib/app-guide/assistant';
import type { AssistantStatus } from '@/lib/app-guide/assistant-client';
import { cn } from '@/lib/utils';
import { AnswerViewCard } from './answer-view';
import type { AssistantExchange } from './assistant-launcher';

const KIND_ICON: Record<GuideLink['kind'], LucideIcon> = { page: FileText, report: FileBarChart, create: Plus, settings: Settings2, record: FileSearch };

/** Say how many questions are left once the day is nearly used up. */
const FEW_LEFT = 5;

function PageLinks({ links, label, onOpen }: { links: readonly GuideLink[]; label: string; onOpen: () => void }) {
  return (
    <ul aria-label={label} className="space-y-1.5">
      {links.map((link) => {
        const Icon = KIND_ICON[link.kind];
        return (
          <li key={link.id}>
            <Link
              href={link.href}
              onClick={onOpen}
              className="flex min-h-11 items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2 text-left transition-colors hover:border-primary/40 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary" aria-hidden="true">
                <Icon className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-foreground">{link.title}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {link.module}
                  {link.pick === 'project' ? ' · pick the project there' : ''}
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function AssistantPanel({
  open,
  onOpenChange,
  status,
  unreachable,
  exchanges,
  busy,
  onAsk,
  onClear,
  onRetry,
  onClosed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** `null` until the server has answered. */
  status: AssistantStatus | null;
  /** The last try to reach the server failed. */
  unreachable: boolean;
  exchanges: readonly AssistantExchange[];
  busy: boolean;
  onAsk: (question: string) => void;
  onClear: () => void;
  onRetry: () => void;
  /** The drawer has closed: the keyboard goes back to the button that opened it. */
  onClosed: () => void;
}) {
  const router = useRouter();
  const { permissions } = useAuth();
  const [text, setText] = useState('');
  /** The whole screen instead of a side drawer. A phone's drawer is the whole screen already. */
  const [wide, setWide] = useState(false);
  const column = wide ? 'mx-auto w-full max-w-5xl' : undefined;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  /** The newest question, with its answer under it. */
  const newestRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);

  const mine = useMemo(() => guideFor(permissions ?? {}).open, [permissions]);
  const ai = status?.ai === true;
  const records = status?.records === true;
  const starters = useMemo(() => starterQuestions(mine, records), [mine, records]);
  /** A question can be asked now, or as soon as the last one is answered. */
  const asking = ai && status.left > 0;
  const typed = text.trim();
  const found = useMemo(() => (typed.length >= 2 ? searchGuide(mine, typed, asking || status === null ? 3 : 8) : []), [mine, typed, asking, status]);
  const canAsk = asking && !busy;

  const newest = exchanges.at(-1);
  const settled = Boolean(newest?.answer || newest?.error);
  // While it works, its last line; once answered, the question at the top, so a long answer is read from its start.
  const showNewest = useCallback(() => {
    if (settled) newestRef.current?.scrollIntoView({ block: 'start' });
    else endRef.current?.scrollIntoView({ block: 'end' });
  }, [settled]);
  useEffect(showNewest, [showNewest, exchanges]);

  const close = () => onOpenChange(false);
  const send = (question: string) => {
    if (!question || !canAsk) return;
    setText('');
    onAsk(question);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends, Shift+Enter starts a line; Enter that picks a word in an Indian-language keyboard does neither.
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    // With no question to ask, Enter opens the best match instead of doing nothing.
    if (asking || status === null) return send(typed);
    if (!found[0]) return;
    close();
    router.push(found[0].href);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        ref={drawerRef}
        side="right"
        className={cn('flex w-full flex-col gap-0 p-0 focus:outline-none', wide ? 'sm:max-w-none' : 'sm:max-w-[430px]')}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          // On a phone the text box would open the keyboard over the suggestions, so the drawer takes the focus.
          (window.matchMedia('(pointer: fine)').matches ? inputRef : drawerRef).current?.focus();
          // The drawer was not there for the effect above when a conversation is opened again.
          showNewest();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
      >
        <div className="flex items-center gap-2.5 border-b border-border py-3 pl-5 pr-12">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary" aria-hidden="true">
            <Sparkles className="h-4 w-4" />
          </span>
          <SheetTitle className="text-base">App Assistant</SheetTitle>
          <InfoTip label="What the assistant can do">
            {records
              ? 'It looks up your records to answer: what is due, what a payment\'s status is, who has it, how much. It also knows where every page and report is. It sees only what you can open, and cannot change anything. AI answers can be wrong: check the record itself.'
              : 'It knows what each module is for and where every page and report is, and shows only pages you can open. It cannot see records or amounts, or change anything. AI answers can be wrong: check the page itself.'}
          </InfoTip>
          <SheetDescription className="sr-only">Find a page or report, or ask where something is.</SheetDescription>
          <div className="ml-auto flex items-center">
            {exchanges.length > 0 && (
              <Button variant="ghost" size="sm" className="h-10" onClick={onClear} disabled={busy}>
                <RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                New chat
              </Button>
            )}
            <Button variant="ghost" size="icon" className="hidden h-10 w-10 sm:inline-flex" onClick={() => setWide(!wide)} aria-label={wide ? 'Back to the side' : 'Full screen'} title={wide ? 'Back to the side' : 'Full screen'}>
              {wide ? <Minimize2 className="h-4 w-4" aria-hidden="true" /> : <Maximize2 className="h-4 w-4" aria-hidden="true" />}
            </Button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {exchanges.length === 0 ? (
            <div className={cn('space-y-3', column)}>
              <p className="text-sm text-muted-foreground">
                {asking ? (records ? 'Ask about dues, payments, status or any record, in any language. Or type a page name to jump to it.' : 'Type a page name to jump to it, or ask a question in any language.') : 'Type the name of a page or report to find it.'}
              </p>
              {canAsk && starters.length > 0 && (
                <ul aria-label="Questions to try" className="space-y-1.5">
                  {starters.map((question) => (
                    <li key={question}>
                      <button
                        type="button"
                        onClick={() => send(question)}
                        className="min-h-11 w-full rounded-lg border border-border px-3 py-2 text-left text-sm transition-colors hover:border-primary/40 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {question}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <div role="log" aria-label="Conversation" className={cn('space-y-5', column)}>
              {exchanges.map((exchange) => {
                const matches = exchange.error ? searchGuide(mine, exchange.question, 3) : [];
                return (
                  <div key={exchange.id} ref={exchange === newest ? newestRef : undefined} className="scroll-mt-4 space-y-3">
                    <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm text-primary-foreground">
                      {exchange.question}
                    </p>
                    {exchange.answer && (
                      <div className="space-y-2.5">
                        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">{exchange.answer.answer}</p>
                        {exchange.answer.views.map((view) => <AnswerViewCard key={view.id} view={view} wide={wide} onOpenRecord={close} />)}
                        {exchange.answer.pages.length > 0 && <PageLinks links={exchange.answer.pages} label="Pages to open" onOpen={close} />}
                      </div>
                    )}
                    {exchange.error && (
                      <div className="space-y-2.5">
                        <p role="alert" className="text-sm font-medium text-danger">{exchange.error}</p>
                        {matches.length > 0 && (
                          <>
                            <p className="text-xs text-muted-foreground">Pages matching your words:</p>
                            <PageLinks links={matches} label="Pages matching your words" onOpen={close} />
                          </>
                        )}
                      </div>
                    )}
                    {!exchange.answer && !exchange.error && (
                      <p className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        {exchange.step ? `${exchange.step}…` : 'Thinking…'}
                      </p>
                    )}
                  </div>
                );
              })}
              <div ref={endRef} />
            </div>
          )}
        </div>

        {/* Drawn from the bottom up: the text box comes first for the keyboard, its results above it. */}
        <div className="flex flex-col-reverse gap-2.5 border-t border-border bg-background px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
          {/* The box and what is written under it, in reading order. */}
          <div className={cn('space-y-2.5', column)}>
            <div className="flex items-end gap-2">
              <Textarea
                ref={inputRef}
                value={text}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={onKeyDown}
                rows={1}
                maxLength={QUESTION_MAX}
                aria-label={asking ? 'Page name or question' : 'Page name'}
                placeholder={asking ? 'Ask anything, or find a page' : 'Find a page or report'}
                className="max-h-32 min-h-11 flex-1 resize-none py-2.5 [field-sizing:content]"
              />
              {ai && (
                <Button size="icon" className="h-11 w-11 shrink-0" onClick={() => send(typed)} disabled={!typed || !canAsk} aria-label="Ask">
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <SendHorizontal className="h-4 w-4" aria-hidden="true" />}
                </Button>
              )}
            </div>
            {ai && status.left <= FEW_LEFT && (
              <p className="text-xs text-muted-foreground">
                {status.left === 0
                  ? 'You have asked all of today\'s questions. Finding a page by name still works.'
                  : `${status.left} ${status.left === 1 ? 'question' : 'questions'} left today.`}
              </p>
            )}
            {status === null && unreachable && (
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <p>AI answers could not be reached. Finding a page by name still works.</p>
                <Button variant="outline" size="sm" className="h-10 shrink-0" onClick={onRetry}>Try again</Button>
              </div>
            )}
          </div>
          {found.length > 0 && (
            <div className={cn('max-h-[40vh] overflow-y-auto', column)}>
              <PageLinks links={found} label="Pages found" onOpen={close} />
            </div>
          )}
          {!asking && status !== null && typed.length >= 2 && found.length === 0 && (
            <p className="text-sm text-muted-foreground">No page you can open matches “{typed}”.</p>
          )}
          <p role="status" className="sr-only">
            {typed.length < 2 ? '' : found.length ? `${found.length} ${found.length === 1 ? 'page' : 'pages'} found` : 'No pages found'}
          </p>
        </div>
      </SheetContent>
    </Sheet>
  );
}
