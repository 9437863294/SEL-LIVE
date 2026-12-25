'use client';

/**
 * "Fill from the bill": the optional box above a form that reads a bill with AI and fills it in.
 * Shared by Recurring Payments › Submit Bill and Expenses › New Request; each says what goes in
 * which box (`onRead`) and keeps the file with its own record (`onFile`).
 *
 * The file is kept whatever happens to the reading, and everything can still be typed by hand.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Camera, CheckCircle2, FileText, Loader2, ScanText, Upload, X } from 'lucide-react';
import { compressPhoto } from '@/components/fleet/photo';
import { InfoTip } from '@/components/shared/info-tip';
import { Button } from '@/components/ui/button';
import { BILL_SCAN_ACCEPT, billFileProblem, billScanTypeOf, NO_BILL, type BillScan, type BillScanNotice } from '@/lib/bill-scan';
import { auth } from '@/lib/firebase';

async function authHeader(): Promise<Record<string, string>> {
  // A page opened directly draws its form before Firebase has restored the sign-in.
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) throw new Error('Your session has expired. Please sign in again.');
  return { Authorization: `Bearer ${await user.getIdToken()}` };
}

const configured = new Map<string, Promise<boolean>>();

/** Whether the server can read bills. Asked once per visit, and only while the form offers it. */
export function useBillScanReady(endpoint: string, wanted: boolean): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    let answer = configured.get(endpoint);
    if (!answer) {
      answer = authHeader()
        .then((headers) => fetch(endpoint, { headers, cache: 'no-store' }))
        .then(async (response) => response.ok && ((await response.json()) as { configured?: boolean }).configured === true)
        .catch(() => false);
      configured.set(endpoint, answer);
      // Not remembered when it failed, so opening the form again asks again.
      void answer.then((yes) => { if (!yes) configured.delete(endpoint); });
    }
    void answer.then((yes) => { if (live) setReady(yes); });
    return () => { live = false; };
  }, [endpoint, wanted]);
  return wanted && ready;
}

/** A phone's photo made small enough to send; a PDF, or a picture this browser cannot open, as it is. */
async function readyToSend(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) return file;
  const photo = await compressPhoto(file, { maxEdge: 2200, quality: 0.85 }).catch(() => file);
  return photo === file ? file : new File([photo], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: photo.type });
}

export interface BillReader {
  reading: boolean;
  /** The file on the form that was read, or is being read. */
  file: File | null;
  error: string;
  notice: BillScanNotice | null;
  /** Reads a bill just chosen or photographed. */
  pick: (file: File) => Promise<void>;
  /** Reads a file the form already holds. */
  readAttached: (file: File) => Promise<void>;
  /** Forgets the bill and takes what it filled out of the form again. */
  undo: () => void;
  /** Forgets the bill and leaves the form alone: after saving. */
  reset: () => void;
}

interface ReaderState {
  reading: boolean;
  file: File | null;
  error: string;
  notice: BillScanNotice | null;
}
const IDLE: ReaderState = { reading: false, file: null, error: '', notice: null };

export function useBillReader({ endpoint, fields, onFile, onRead }: {
  endpoint: string;
  /** Sent beside the file: which payment or department it is for. */
  fields: Record<string, string>;
  /** Takes the file, to keep it with the record. */
  onFile: (file: File) => void;
  /** Fills the form and says what was done. Given `NO_BILL`, it only takes out what the last bill filled. */
  onRead: (scan: BillScan) => BillScanNotice;
}): BillReader {
  const [state, setState] = useState(IDLE);
  const running = useRef<AbortController | null>(null);
  // The form as it is when the answer comes, not as it was when the bill was sent.
  const latest = useRef({ endpoint, fields, onFile, onRead });
  useEffect(() => { latest.current = { endpoint, fields, onFile, onRead }; });
  useEffect(() => () => running.current?.abort(), []);

  const read = useCallback(async (chosen: File, isNew: boolean) => {
    running.current?.abort();
    const run = new AbortController();
    running.current = run;
    const fail = (error: string) => { if (!run.signal.aborted) setState((current) => ({ ...current, reading: false, error })); };
    setState((current) => ({ ...current, reading: true, error: '' }));
    try {
      const file = await readyToSend(chosen);
      if (run.signal.aborted) return;
      const problem = billFileProblem(file);
      if (problem) return fail(problem);
      // The last bill's figures go before this one is read: should it fail, they must not stay beside another bill's file.
      latest.current.onRead(NO_BILL);
      if (isNew) latest.current.onFile(file);
      const kept = isNew ? file : chosen;
      setState({ ...IDLE, reading: true, file: kept });
      const body = new FormData();
      for (const [key, value] of Object.entries(latest.current.fields)) if (value) body.append(key, value);
      body.append('file', file, file.name);
      const response = await fetch(latest.current.endpoint, { method: 'POST', headers: await authHeader(), body, signal: run.signal });
      const answer = (await response.json().catch(() => ({}))) as { scan?: BillScan; error?: string };
      if (run.signal.aborted) return;
      if (!response.ok || !answer.scan) return fail(answer.error || `The bill could not be read (${response.status}).`);
      if (!answer.scan.isBill) return fail('This does not look like a bill, so nothing was filled. The file is still attached.');
      setState({ ...IDLE, file: kept, notice: latest.current.onRead(answer.scan) });
    } catch (error) {
      fail(error instanceof TypeError ? 'The server could not be reached. Check your connection.' : error instanceof Error ? error.message : 'The bill could not be read.');
    }
  }, []);

  const pick = useCallback((file: File) => read(file, true), [read]);
  const readAttached = useCallback((file: File) => read(file, false), [read]);
  const reset = useCallback(() => {
    running.current?.abort();
    setState(IDLE);
  }, []);
  const undo = useCallback(() => {
    latest.current.onRead(NO_BILL);
    reset();
  }, [reset]);
  return { ...state, pick, readAttached, undo, reset };
}

const listed = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function Line({ tone, children }: { tone: 'ok' | 'warn' | 'plain'; children: ReactNode }) {
  return (
    <li className={`flex items-start gap-1.5 ${tone === 'warn' ? 'text-amber-800' : tone === 'plain' ? 'text-muted-foreground' : ''}`}>
      {tone === 'ok' && <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />}
      {tone === 'warn' && <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
      <span className="min-w-0 break-words">{children}</span>
    </li>
  );
}

export function BillScanBox({ reader, disabled, attached, onRemove, checkBefore, children }: {
  reader: BillReader;
  disabled?: boolean;
  /** The file the form holds now. One that was not read is offered for reading. */
  attached: File | null;
  /** Takes the file off the form again. */
  onRemove?: () => void;
  /** What the person does next: "before you confirm". */
  checkBefore: string;
  /** What happens to the file, for the (i). */
  children: ReactNode;
}) {
  const chooser = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const { reading, file, error, notice } = reader;
  const take = (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = '';
    if (file) void reader.pick(file);
  };
  const replaced = file !== null && attached !== file;
  // A file put on the form some other way, or one worth another try: the reading failed, or typing was in its way.
  const isWorthReading = attached !== file || Boolean(error || notice?.kept.length);
  const offerAttached = attached && isWorthReading && billScanTypeOf(attached.name, attached.type) ? attached : null;
  const off = disabled || reading;
  return (
    <section aria-label="Fill from the bill with AI" className="rounded-lg border border-primary/20 bg-primary/5 p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-center gap-2 text-sm font-medium">
          {reading ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" aria-hidden="true" /> : <ScanText className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
          Fill from the bill with AI
          <span className="font-normal text-muted-foreground">(optional)</span>
          <InfoTip label="About filling from the bill">
            Claude reads the PDF or photo and fills in what the bill says. What you have typed stays. Nothing is saved until you do it yourself. {children}
          </InfoTip>
        </div>
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          {offerAttached && (
            <Button type="button" size="sm" variant="outline" disabled={off} onClick={() => void reader.readAttached(offerAttached)}>
              <ScanText className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" /> {attached === file ? 'Read again' : 'Read the attached file'}
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" className="sm:hidden" disabled={off} onClick={() => camera.current?.click()}>
            <Camera className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" /> Take photo
          </Button>
          <Button type="button" size="sm" disabled={off} onClick={() => chooser.current?.click()}>
            <Upload className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" /> {file ? 'Choose another' : 'Choose bill'}
          </Button>
          <input ref={chooser} type="file" accept={BILL_SCAN_ACCEPT} hidden aria-label="Bill to read" onChange={(event) => take(event.target)} />
          <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-label="Photograph the bill" onChange={(event) => take(event.target)} />
        </div>
      </div>

      {file && !replaced && (
        <p className="mt-2 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 truncate" title={file.name}>{file.name}</span>
          {onRemove && !reading && (
            <button type="button" className="shrink-0 rounded p-0.5 hover:text-foreground" aria-label={`Remove ${file.name} and what it filled`} disabled={disabled} onClick={onRemove}>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </p>
      )}

      <div aria-live="polite" className="text-xs">
        {replaced && !reading && (
          <p className="mt-2 flex items-start gap-1.5 text-amber-800">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{file.name} was read but is no longer attached. {attached ? `${attached.name} took its place.` : 'Attach it again to keep it.'}</span>
          </p>
        )}
        {reading && <p className="mt-1.5 text-muted-foreground">Reading the bill. This usually takes a few seconds.</p>}
        {!reading && error && (
          <p className="mt-1.5 flex items-start gap-1.5 text-rose-700">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{error} You can fill the form by hand.</span>
          </p>
        )}
        {!reading && !error && notice && (
          <ul className="mt-2 space-y-1 border-t border-primary/20 pt-2">
            {notice.filled.length ? (
              <Line tone="ok">Filled {listed(notice.filled)}. Check each against the bill {checkBefore}.</Line>
            ) : (
              <Line tone="plain">The bill gave nothing for the empty boxes.</Line>
            )}
            {notice.unclear.length > 0 && <Line tone="warn">Hard to read on the bill: {listed(notice.unclear)}.</Line>}
            {notice.warnings.map((text) => <Line key={text} tone="warn">{text}</Line>)}
            {notice.kept.length > 0 && <Line tone="plain">{sentence(listed(notice.kept))}: left as you typed it, though the bill says something else.</Line>}
          </ul>
        )}
      </div>
    </section>
  );
}
