'use client';

/**
 * The App Assistant's button in the header, for those who have it (Settings › App Assistant › Who can
 * use it); the server is asked once when the header loads. The conversation is kept here, not in the panel, so it is
 * still there after opening a page from an answer and coming back. The panel is loaded on the first
 * click: the header is on every page, and most visits never open it.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useAuth } from '@/components/auth/AuthProvider';
import { ASSISTANT_CHANGED, askAssistant, fetchAssistantStatus, type AssistantStatus } from '@/lib/app-guide/assistant-client';
import { answerNote, type AssistantAnswer, type AssistantTurn } from '@/lib/app-guide/assistant';

const AssistantPanel = dynamic(() => import('./assistant-panel').then((m) => m.AssistantPanel), { ssr: false });

/** One question and what came back. */
export interface AssistantExchange {
  id: number;
  question: string;
  /** What is being looked at now, while the answer is worked out. */
  step?: string;
  answer?: AssistantAnswer;
  error?: string;
}

export function AssistantLauncher() {
  const { user } = useAuth();
  // One launcher per person: Switch User must not carry a conversation, or the button, to somebody else.
  return user ? <Launcher key={user.id} /> : null;
}

function Launcher() {
  const [open, setOpen] = useState(false);
  const [everOpened, setEverOpened] = useState(false);
  const [status, setStatus] = useState<AssistantStatus | null>(null);
  /** The server could not be asked whether AI answers are on: not the same as their being off. */
  const [unreachable, setUnreachable] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [exchanges, setExchanges] = useState<AssistantExchange[]>([]);
  const busy = exchanges.some((exchange) => !exchange.answer && !exchange.error);

  const loadStatus = useCallback(
    () =>
      fetchAssistantStatus().then(
        (found) => {
          setStatus(found);
          setUnreachable(false);
        },
        () => setUnreachable(true),
      ),
    [],
  );

  useEffect(() => {
    const check = () => void loadStatus();
    check();
    window.addEventListener(ASSISTANT_CHANGED, check);
    return () => window.removeEventListener(ASSISTANT_CHANGED, check);
  }, [loadStatus]);

  const show = () => {
    setOpen(true);
    setEverOpened(true);
    // Read on every opening: the day's questions run out, and an administrator may switch AI off.
    void loadStatus();
  };

  const ask = useCallback(async (question: string) => {
    const id = Date.now();
    const history: AssistantTurn[] = exchanges
      .filter((exchange) => exchange.answer)
      .flatMap((exchange) => [
        { role: 'user' as const, content: exchange.question },
        { role: 'assistant' as const, content: answerNote(exchange.answer!) },
      ]);
    const settle = (result: Partial<AssistantExchange>) =>
      setExchanges((before) => before.map((exchange) => (exchange.id === id ? { ...exchange, ...result } : exchange)));
    setExchanges((before) => [...before, { id, question }]);
    try {
      const page = `${window.location.pathname}${window.location.search}`;
      const { left, ...answer } = await askAssistant({ question, history, page }, (step) => settle({ step }));
      settle({ answer });
      setStatus((before) => ({ available: true, ai: true, records: before?.records ?? false, left }));
    } catch (error) {
      settle({ error: error instanceof Error ? error.message : 'Your question could not be answered. Try again.' });
      // It may have failed because AI was switched off, or the day's questions ran out in another tab.
      void loadStatus();
    }
  }, [exchanges, loadStatus]);

  // Hidden until the server says this person has it, and again once it is switched off.
  if (!status?.available) return null;

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button ref={buttonRef} variant="ghost" size="icon" className="relative h-10 w-10 rounded-full" aria-label="App Assistant" aria-haspopup="dialog" onClick={show}>
            <Sparkles className="h-5 w-5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>App Assistant — ask about your records, or find a page</TooltipContent>
      </Tooltip>
      {everOpened && (
        <AssistantPanel
          open={open}
          onOpenChange={setOpen}
          status={status}
          unreachable={unreachable}
          onRetry={loadStatus}
          onClosed={() => buttonRef.current?.focus()}
          exchanges={exchanges}
          busy={busy}
          onAsk={ask}
          onClear={() => setExchanges([])}
        />
      )}
    </>
  );
}
