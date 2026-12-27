

'use client';

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { TableCard } from '@/components/shared/table-card';
import { StatusBadge } from '@/components/shared/status-badge';
import type { InsuranceTask, WorkflowStep } from '@/lib/types';
import { actionName as getActionName, FINISHING_ACTIONS, taskRecordHref, taskWords } from '@/lib/insurance-tasks';
import { format } from 'date-fns';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useAuth } from '@/components/auth/AuthProvider';
import { Textarea } from '@/components/ui/textarea';
import { useState, useMemo } from 'react';
import Link from 'next/link';
import { ExternalLink, Loader2 } from 'lucide-react';
import { formatInr } from '@/lib/insurance';
import { Input } from '@/components/ui/input';

interface ViewInsuranceTaskDialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  task: InsuranceTask | null;
  workflow: WorkflowStep[] | null;
  onAction?: (taskId: string, action: string, comment: string, file?: File) => Promise<void>;
  isActionLoading?: boolean;
}

type EnrichedStep = WorkflowStep & {
    assignedUserName?: string;
    completionDate?: string;
    deadline?: string;
    status: 'Pending' | 'Completed' | 'Current';
};

export default function ViewInsuranceTaskDialog({ isOpen, onOpenChange, task, workflow, onAction, isActionLoading }: ViewInsuranceTaskDialogProps) {
  const { user, users } = useAuth();
  const [actionComment, setActionComment] = useState('');
  const [file, setFile] = useState<File | null>(null);

  // A comment typed for one task must not carry over to the next one opened, so reset on change.
  const resetKey = `${task?.id ?? ''}:${isOpen}`;
  const [seenKey, setSeenKey] = useState(resetKey);
  if (seenKey !== resetKey) {
    setSeenKey(resetKey);
    setActionComment('');
    setFile(null);
  }
  
  const currentStep = useMemo(() => {
    if (!task || !workflow) return null;
    return workflow.find(s => s.id === task.currentStepId) || null;
  }, [task, workflow]);

  const isActionAllowed = user && task?.assignees?.includes(user.id) && task.status !== 'Completed' && task.status !== 'Rejected';

  // Without a workflow the task can still be read; only its steps are missing.
  if (!task) return null;
  const steps = workflow ?? [];

  const getEnrichedSteps = (): EnrichedStep[] => {
    const history = task.history || [];
    const currentStepIndex = steps.findIndex(s => s.id === task.currentStepId);
    const userMap = new Map(users.map(u => [u.id, u.name]));

    const allStepsWithDetails = steps.map((wfStep, index) => {
        const historyEntries = history.filter(h => h.stepName === wfStep.name);
        const completionEntry = historyEntries.findLast(h => FINISHING_ACTIONS.includes(h.action));
        
        let status: EnrichedStep['status'] = 'Pending';
        if (wfStep.id === task.currentStepId) {
          status = 'Current';
        } else if (completionEntry) {
          status = 'Completed';
        } else if (currentStepIndex > -1 && index < currentStepIndex) {
          status = 'Completed';
        }

        let assignedUserName = 'N/A';
        const completionUser = completionEntry ? userMap.get(completionEntry.userId) : null;
        if(completionUser) {
            assignedUserName = completionUser;
        } else if (status === 'Current' && task.assignees) {
            assignedUserName = task.assignees.map(id => userMap.get(id) || 'Unknown').join(', ');
        }
        
        return {
            ...wfStep,
            assignedUserName,
            completionDate: completionEntry ? format(completionEntry.timestamp.toDate(), 'dd MMM, yy HH:mm') : '-',
            deadline: (status === 'Current' && task.deadline) ? format(task.deadline.toDate(), 'dd MMM, yy HH:mm') : '-',
            status,
        };
    });
    return allStepsWithDetails;
  }
  
  const enrichedSteps = getEnrichedSteps();
  const isUploadRequired = currentStep?.upload === 'Required';
  const takesUpload = isUploadRequired || currentStep?.upload === 'Optional';
  const words = taskWords(task);
  const needsReason = (name: string) => name === 'Reject' || name === 'Needs Correction';
  
  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Task Details: {task.policyNo}</DialogTitle>
        </DialogHeader>
        <ScrollArea className="max-h-[70vh] p-1 pr-4">
          <div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                <div><Label>{task.policyKind === 'licence' ? 'Licence No' : 'Policy No'}</Label><p className="font-medium">{task.policyNo}</p></div>
                <div><Label>{task.policyKind === 'licence' ? 'Licence' : 'Insured'}</Label><p className="font-medium">{task.insuredPerson}</p></div>
                <div><Label>{words.date} On</Label><p className="font-medium">{format(task.dueDate.toDate(), 'dd MMM, yyyy')}</p></div>
                <div><Label>Task</Label><p className="font-medium">{task.taskType}</p></div>
                {task.amount ? <div><Label>{words.amount}</Label><p className="font-medium tabular-nums">{formatInr(task.amount)}</p></div> : null}
                <div>
                  <Label>{task.policyKind === 'licence' ? 'Record' : 'Policy'}</Label>
                  <Link
                    href={taskRecordHref(task)}
                    className="flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    {task.policyKind === 'licence' ? 'Open licence' : 'Open policy'} <ExternalLink className="h-3 w-3" />
                  </Link>
                </div>
            </div>
            
            <Separator />

            <TableCard title="Workflow Status" scroll="natural">
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead>Stage</TableHead>
                            <TableHead>Assigned User</TableHead>
                            <TableHead>Deadline</TableHead>
                            <TableHead>Completed</TableHead>
                            <TableHead>Status</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {enrichedSteps.length > 0 ? (
                            enrichedSteps.map((step, index) => (
                                <TableRow key={index}>
                                    <TableCell className="font-medium">{step.name}</TableCell>
                                    <TableCell>{step.assignedUserName}</TableCell>
                                    <TableCell className="whitespace-nowrap">{step.deadline}</TableCell>
                                    <TableCell className="whitespace-nowrap">{step.completionDate}</TableCell>
                                    <TableCell>
                                    {/* Here "Current" is the step in progress and "Pending" one not reached yet. */}
                                    <StatusBadge
                                        status={step.status}
                                        tone={step.status === 'Current' ? 'progress' : step.status === 'Pending' ? 'neutral' : undefined}
                                        dot={step.status === 'Current'}
                                    />
                                    </TableCell>
                                </TableRow>
                            ))
                        ) : (
                            <TableRow>
                                <TableCell colSpan={5} className="text-center h-24">
                                    No workflow data to display.
                                </TableCell>
                            </TableRow>
                        )}
                    </TableBody>
                </Table>
            </TableCard>
            {(task.history?.length ?? 0) > 0 && (
              <section>
                <h3 className="mb-2 text-sm font-semibold">What Was Done</h3>
                <ul className="divide-y divide-border/60 rounded-lg border border-border/60 text-sm">
                  {[...task.history].reverse().map((entry, i) => (
                    <li key={i} className="space-y-1 px-3 py-2">
                      <div className="flex flex-wrap items-center justify-between gap-x-3">
                        <span className="font-medium">{entry.action} · {entry.stepName}</span>
                        <span className="text-xs text-muted-foreground">{entry.userName || 'Unknown'} · {format(entry.timestamp.toDate(), 'dd MMM yyyy, HH:mm')}</span>
                      </div>
                      {entry.comment && <p className="text-muted-foreground">{entry.comment}</p>}
                      {entry.attachment && (
                        <a href={entry.attachment.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                          {entry.attachment.name} <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
             {isActionAllowed && (
                  <div className="space-y-4 pt-4 border-t">
                      {currentStep?.description && (
                        <p className="whitespace-pre-line rounded-lg bg-muted/50 px-3 py-2 text-sm">{currentStep.description}</p>
                      )}
                      {takesUpload && (
                        <div>
                            <Label htmlFor="file-upload" className={isUploadRequired ? 'font-semibold text-destructive' : undefined}>{isUploadRequired ? 'Upload Required Document' : 'Document (optional)'}</Label>
                            <Input id="file-upload" type="file" className="mt-1" onChange={(e) => setFile(e.target.files?.[0] || null)} />
                        </div>
                      )}
                      <div>
                          <Label>Action Comment</Label>
                          <Textarea 
                              placeholder="Add a comment (required to reject or send back)"
                              value={actionComment}
                              onChange={(e) => setActionComment(e.target.value)}
                          />
                      </div>
                  </div>
              )}
          </div>
        </ScrollArea>
        <DialogFooter className="mt-4 pr-4">
           {isActionAllowed && (
            <div className="flex flex-wrap gap-2">
                {currentStep?.actions.map(action => {
                    const actionName = getActionName(action);
                    return (
                    <Button
                      key={actionName}
                      variant={actionName === 'Reject' ? 'destructive' : 'default'}
                      onClick={() => onAction?.(task.id, actionName, actionComment, file || undefined)}
                      disabled={isActionLoading || (isUploadRequired && !file) || (needsReason(actionName) && !actionComment.trim())}
                    >
                        {isActionLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                        {actionName}
                    </Button>
                )})}
            </div>
           )}
          <DialogClose asChild>
            <Button variant="outline">Close</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
