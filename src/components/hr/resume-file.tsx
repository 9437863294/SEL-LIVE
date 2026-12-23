'use client';

import { useRef, useState } from 'react';
import { FileText, Link2, Loader2, Upload, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { auth } from '@/lib/firebase';
import {
  HR_RESUME_ACCEPT,
  formatResumeSize,
  resumeFileProblem,
  type UploadedResume,
} from '@/lib/hr-resume';
import type { ResumeScanResult } from '@/lib/hr-resume-scan';
import { cn } from '@/lib/utils';

/**
 * Candidate resumes in the browser: upload, open, and the field the Add candidate dialog shows.
 *
 * Files never touch Storage from here — they go through `/api/hr/resumes` with the signed-in user's
 * ID token, and come back the same way (see src/lib/hr-resume.ts for why).
 */

async function authHeader(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new Error('You are signed out. Sign in again.');
  return { Authorization: `Bearer ${await user.getIdToken()}` };
}

async function errorMessage(response: Response, fallback: string): Promise<string> {
  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  return payload.error || fallback;
}

export async function uploadResume(file: File): Promise<UploadedResume> {
  const form = new FormData();
  form.append('file', file);
  const response = await fetch('/api/hr/resumes', { method: 'POST', headers: await authHeader(), body: form });
  if (!response.ok) throw new Error(await errorMessage(response, 'The resume could not be uploaded.'));
  return ((await response.json()) as { resume: UploadedResume }).resume;
}

/** Whether the Add candidate form offers Scan resume: on in HR Settings and set up on the server. Never throws. */
export async function resumeScanAvailable(): Promise<boolean> {
  try {
    const response = await fetch('/api/hr/resumes/scan', { headers: await authHeader() });
    return response.ok && Boolean(((await response.json()) as { available?: boolean }).available);
  } catch {
    return false;
  }
}

/** Reads an uploaded resume with Claude: the form fields it states, already checked. Saves nothing. */
export async function scanUploadedResume(resumeFileId: string): Promise<ResumeScanResult> {
  const response = await fetch('/api/hr/resumes/scan', {
    method: 'POST',
    headers: { ...(await authHeader()), 'Content-Type': 'application/json' },
    body: JSON.stringify({ resumeFileId }),
  });
  if (!response.ok) throw new Error(await errorMessage(response, 'The resume could not be scanned.'));
  return ((await response.json()) as { fields: ResumeScanResult }).fields;
}

/**
 * Opens a stored resume: a PDF in a new tab, a Word file as a download.
 *
 * The tab is opened *before* the download, while the click still counts as the user's — opened
 * after an `await`, browsers treat it as a popup and block it.
 */
export async function openStoredResume(resume: {
  resumeFileId: string;
  resumeFileName?: string;
  resumeContentType?: string;
}): Promise<void> {
  const isPdf = !resume.resumeContentType || resume.resumeContentType === 'application/pdf';
  const tab = isPdf ? window.open('', '_blank') : null;
  try {
    const response = await fetch(`/api/hr/resumes/${encodeURIComponent(resume.resumeFileId)}`, {
      headers: await authHeader(),
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(await errorMessage(response, 'The resume could not be opened.'));
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    if (tab && blob.type === 'application/pdf') {
      tab.opener = null;
      tab.location.href = url;
    } else {
      tab?.close();
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = resume.resumeFileName || 'resume';
      anchor.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    tab?.close();
    throw error;
  }
}

/** The candidate fields a resume lives in. */
export interface CandidateResumeFields {
  resumeUrl?: string;
  resumeFileId?: string;
  resumeFileName?: string;
  resumeContentType?: string;
}

/**
 * "Resume" as a link: the uploaded file when there is one, else the stored link. Renders nothing
 * when the candidate has neither. `asButton` gives an outline button (page headers).
 */
export function ResumeLink({
  candidate,
  className,
  children,
  asButton = false,
}: {
  candidate: CandidateResumeFields | null | undefined;
  className?: string;
  children: React.ReactNode;
  asButton?: boolean;
}) {
  const { toast } = useToast();
  const [opening, setOpening] = useState(false);
  if (!candidate?.resumeFileId && !candidate?.resumeUrl) return null;

  if (candidate.resumeFileId) {
    const fileId = candidate.resumeFileId;
    const open = async () => {
      setOpening(true);
      try {
        await openStoredResume({ ...candidate, resumeFileId: fileId });
      } catch (error) {
        toast({
          title: 'Could not open the resume',
          description: error instanceof Error ? error.message : 'Something went wrong.',
          variant: 'destructive',
        });
      } finally {
        setOpening(false);
      }
    };
    if (asButton) {
      return (
        <Button type="button" variant="outline" className={cn('gap-2', className)} onClick={open} disabled={opening}>
          {opening ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />} {children}
        </Button>
      );
    }
    return (
      <button type="button" onClick={open} disabled={opening} className={cn('inline-flex items-center gap-1', className)}>
        {opening && <Loader2 className="h-3 w-3 animate-spin" />}
        {children}
      </button>
    );
  }

  if (asButton) {
    return (
      <Button asChild variant="outline" className={cn('gap-2', className)}>
        <a href={candidate.resumeUrl} target="_blank" rel="noreferrer">
          <FileText className="h-4 w-4" /> {children}
        </a>
      </Button>
    );
  }
  return (
    <a href={candidate.resumeUrl} target="_blank" rel="noreferrer" className={className}>
      {children}
    </a>
  );
}

/**
 * The resume field of the Add candidate dialog: pick or drop a file and it uploads at once, so the
 * profile only has to name it. A link (Naukri, a shared drive) stays available beside it. Without
 * Candidates › Upload Resume the field offers the link alone.
 */
export function ResumeUploadField({
  resume,
  onResumeChange,
  resumeUrl,
  onResumeUrlChange,
  canUpload,
  onUploadingChange,
  label,
}: {
  resume: UploadedResume | null;
  onResumeChange: (resume: UploadedResume | null) => void;
  resumeUrl: string;
  onResumeUrlChange: (url: string) => void;
  canUpload: boolean;
  onUploadingChange?: (uploading: boolean) => void;
  /** Replaces the built-in "Resume" / "Resume link" label, e.g. with the field as HR named it. */
  label?: React.ReactNode;
}) {
  const { toast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [showLink, setShowLink] = useState(Boolean(resumeUrl));

  const take = async (file: File | undefined) => {
    if (!file) return;
    const problem = resumeFileProblem(file);
    if (problem) {
      toast({ title: 'Choose another file', description: problem, variant: 'destructive' });
      return;
    }
    setUploading(true);
    onUploadingChange?.(true);
    try {
      onResumeChange(await uploadResume(file));
    } catch (error) {
      toast({
        title: 'Resume not uploaded',
        description: error instanceof Error ? error.message : 'Something went wrong.',
        variant: 'destructive',
      });
    } finally {
      setUploading(false);
      onUploadingChange?.(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const linkField = (
    <div>
      {!canUpload && (label ?? <Label className="text-xs">Resume link</Label>)}
      <div className="relative">
        <Link2 className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={resumeUrl}
          onChange={event => onResumeUrlChange(event.target.value)}
          placeholder="https://… (job portal or shared drive)"
          className="pl-8"
        />
      </div>
    </div>
  );

  if (!canUpload) return linkField;

  return (
    <div className="space-y-2">
      {label ?? <Label className="text-xs">Resume</Label>}
      <input
        ref={inputRef}
        type="file"
        accept={HR_RESUME_ACCEPT}
        className="hidden"
        onChange={event => take(event.target.files?.[0])}
      />

      {resume ? (
        <div className="flex min-w-0 items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2">
          <FileText className="h-5 w-5 shrink-0 text-emerald-700" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-slate-800">{resume.resumeFileName}</p>
            <p className="text-[11px] text-muted-foreground">{formatResumeSize(resume.resumeFileSize)} · uploaded</p>
          </div>
          <ResumeLink candidate={resume} className="text-xs font-medium text-indigo-700 underline">
            View
          </ResumeLink>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 shrink-0"
            onClick={() => onResumeChange(null)}
            aria-label="Remove the resume"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      ) : (
        <button
          type="button"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
          onDragOver={event => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={event => {
            event.preventDefault();
            setDragging(false);
            void take(event.dataTransfer.files?.[0]);
          }}
          className={cn(
            'flex w-full flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed px-4 py-5 text-center transition-colors',
            dragging ? 'border-indigo-400 bg-indigo-50' : 'border-slate-200 bg-slate-50',
            uploading && 'cursor-wait opacity-70',
          )}
        >
          {uploading ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin text-indigo-600" />
              <span className="text-sm font-medium text-slate-700">Uploading…</span>
            </>
          ) : (
            <>
              <Upload className="h-5 w-5 text-indigo-600" />
              <span className="text-sm font-medium text-slate-700">Upload resume</span>
              <span className="text-[11px] text-muted-foreground">Click or drop a file · PDF, DOC or DOCX · up to 5 MB</span>
            </>
          )}
        </button>
      )}

      {showLink ? (
        linkField
      ) : (
        <button
          type="button"
          onClick={() => setShowLink(true)}
          className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 underline"
        >
          <Link2 className="h-3 w-3" /> Add a link instead (job portal, shared drive)
        </button>
      )}
    </div>
  );
}
