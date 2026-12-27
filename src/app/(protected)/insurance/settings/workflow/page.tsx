

'use client';

import { useState, useEffect } from 'react';
import { Save, Trash2, Plus, GripVertical, ShieldAlert, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/lib/firebase';
import { doc, getDoc, setDoc, collection, getDocs } from 'firebase/firestore';
import type { WorkflowStep, User, Project, Department, AmountBasedCondition } from '@/lib/types';
import { personOptionLabel } from '@/lib/people-directory';
import { withDesignations } from '@/lib/people-directory-client';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Checkbox } from '@/components/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useAuth } from '@/components/auth/AuthProvider';
import { logUserActivity } from '@/lib/activity-logger';
import { STEP_ACTIONS, workflowProblems } from '@/lib/insurance-tasks';
import { cn } from '@/lib/utils';
import { Textarea } from '@/components/ui/textarea';
import { PageHeader } from '@/components/shared/page-header';
import { InfoTip } from '@/components/shared/info-tip';


const initialSteps: WorkflowStep[] = [
    { 
        id: '1', 
        name: 'Document Verification', 
        tat: 24, // 1 day
        assignmentType: 'User-based',
        assignedTo: [],
        actions: ['Approve', 'Reject', 'Needs Correction'],
        upload: 'Required',
    },
    { 
        id: '2', 
        name: 'Payment Approval', 
        tat: 16,
        assignmentType: 'User-based',
        assignedTo: [],
        actions: ['Approve', 'Reject'],
        upload: 'Optional',
    },
    { 
        id: '3', 
        name: 'Policy Issued', 
        tat: 48,
        assignmentType: 'User-based',
        assignedTo: [],
        actions: ['Complete'],
        upload: 'Required',
    },
];


export default function InsuranceWorkflowConfigurationPage() {
    const { toast } = useToast();
    const { user } = useAuth();
    const { can, isLoading: isAuthLoading } = useAuthorization();
    
    const [steps, setSteps] = useState<WorkflowStep[]>([]);
    const [users, setUsers] = useState<User[]>([]);
    const [projects, setProjects] = useState<Project[]>([]);
    const [departments, setDepartments] = useState<Department[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);
    
    const canViewPage = can('View', 'Insurance.Settings');
    // Viewing the workflow is not changing it: saving needs Edit, and without it the form is read-only.
    const canEdit = can('Edit', 'Insurance.Settings');

    useEffect(() => {
        if (!isAuthLoading) {
            if(canViewPage) {
                fetchData();
            } else {
                setIsLoading(false);
            }
        }
    }, [isAuthLoading, canViewPage]);

    const fetchData = async () => {
        setIsLoading(true);
        try {
            const [usersSnap, projectsSnap, departmentsSnap, workflowSnap] = await Promise.all([
                getDocs(collection(db, 'users')),
                getDocs(collection(db, 'projects')),
                getDocs(collection(db, 'departments')),
                getDoc(doc(db, 'workflows', 'insurance-workflow')),
            ]);
            setUsers(await withDesignations(usersSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as User))));
            setProjects(projectsSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Project)));
            setDepartments(departmentsSnap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Department)));

            if (workflowSnap.exists() && workflowSnap.data().steps.length > 0) {
                setSteps(workflowSnap.data().steps);
            } else {
                setSteps(initialSteps);
            }
        } catch (error) {
            console.error("Error fetching data: ", error);
            toast({ title: 'Error', description: 'Failed to fetch configuration data.', variant: 'destructive' });
        }
        setIsLoading(false);
    };
    
    const handleAddStep = () => {
        const newStep: WorkflowStep = {
            // Open tasks remember the step they are at by this id, so it is never reused or renumbered.
            id: crypto.randomUUID(),
            name: `New Step ${steps.length + 1}`,
            tat: 8,
            assignmentType: 'User-based',
            assignedTo: [],
            actions: [],
            upload: 'Optional',
        };
        setSteps([...steps, newStep]);
    };
    
    const handleDeleteStep = (id: string) => {
        setSteps(steps.filter(step => step.id !== id));
    };
    
    const handleStepChange = (id: string, field: keyof WorkflowStep, value: any) => {
        setSteps(steps.map(step => {
            if (step.id === id) {
                const updatedStep = { ...step, [field]: value } as WorkflowStep;
                if (field === 'assignmentType') {
                    if (value === 'Amount-based') {
                        return {
                            ...updatedStep,
                            assignmentType: 'Amount-based',
                            assignedTo: [{ id: crypto.randomUUID(), type: 'Below', amount1: 0, userId: '' }],
                        } as WorkflowStep;
                    } else if (value === 'User-based') {
                        return {
                            ...updatedStep,
                            assignmentType: 'User-based',
                            assignedTo: [],
                        } as WorkflowStep;
                    } else {
                        return {
                            ...updatedStep,
                            assignmentType: value as 'Role-based' | 'Project-based' | 'Department-based',
                            assignedTo: {},
                        } as WorkflowStep;
                    }
                }
                return updatedStep as WorkflowStep;
            }
            return step;
        }) as WorkflowStep[]);
    };
    
    const handleAssignmentDetailChange = (stepId: string, detailKey: string, userType: 'primary' | 'alternative', userId: string) => {
        setSteps(steps.map(step => {
            if (step.id === stepId) {
                const currentAssignments = (step.assignedTo as Record<string, { primary: string, alternative?: string }>) || {};
                const newAssignedTo = {
                    ...currentAssignments,
                    [detailKey]: {
                        ...currentAssignments[detailKey],
                        [userType]: userId,
                    }
                };
                return { ...step, assignedTo: newAssignedTo } as WorkflowStep;
            }
            return step;
        }) as WorkflowStep[]);
    };

    const handleActionChange = (stepId: string, action: string, checked: boolean) => {
        setSteps(steps.map(step => {
            if (step.id === stepId) {
                const newActions = checked 
                    ? [...step.actions, action]
                    : step.actions.filter(a => a !== action);
                return { ...step, actions: newActions };
            }
            return step;
        }));
    };

    const handleAmountConditionChange = (stepId: string, conditionId: string, field: keyof AmountBasedCondition, value: any) => {
        setSteps(steps.map(step => {
            if (step.id === stepId) {
                const updatedAssignedTo = (step.assignedTo as AmountBasedCondition[]).map(cond => {
                    if (cond.id === conditionId) {
                        return { ...cond, [field]: value };
                    }
                    return cond;
                });
                return { ...step, assignedTo: updatedAssignedTo } as WorkflowStep;
            }
            return step;
        }) as WorkflowStep[]);
    };

    const handleAddAmountCondition = (stepId: string) => {
        setSteps(steps.map(step => {
            if (step.id === stepId) {
                const newCondition: AmountBasedCondition = {
                    id: crypto.randomUUID(),
                    type: 'Between',
                    amount1: 0,
                    amount2: 10000,
                    userId: ''
                };
                return { ...step, assignedTo: [...(step.assignedTo as AmountBasedCondition[]), newCondition] } as WorkflowStep;
            }
            return step;
        }) as WorkflowStep[]);
    };

    const handleDeleteAmountCondition = (stepId: string, conditionId: string) => {
        setSteps(steps.map(step => {
            if (step.id === stepId) {
                const newAssignedTo = (step.assignedTo as AmountBasedCondition[]).filter(cond => cond.id !== conditionId);
                return { ...step, assignedTo: newAssignedTo } as WorkflowStep;
            }
            return step;
        }) as WorkflowStep[]);
    };

    const handleSave = async () => {
        if (!user || !canEdit) return;
        const problems = workflowProblems(steps);
        if (problems.length > 0) {
            toast({ title: 'Workflow not saved', description: problems.join(' '), variant: 'destructive' });
            return;
        }
        setIsSaving(true);
        try {
            const workflowRef = doc(db, 'workflows', 'insurance-workflow');
            await setDoc(workflowRef, { steps: steps });
            await logUserActivity({
                userId: user.id,
                userName: user.name,
                userEmail: user.email,
                module: 'Insurance',
                action: 'Update Insurance Workflow',
                details: { stepCount: steps.length }
            });
            toast({ title: 'Success', description: 'Workflow configuration saved.' });
        } catch (error) {
            console.error("Error saving workflow: ", error);
            toast({ title: 'Error', description: 'Failed to save configuration.', variant: 'destructive' });
        } finally {
            setIsSaving(false);
        }
    };
    
    if(isAuthLoading || (isLoading && canViewPage)) {
        return (
            <div className="w-full max-w-4xl mx-auto pr-14">
                <Skeleton className="h-10 w-96 mb-6" />
                <Skeleton className="h-96 w-full" />
            </div>
        )
    }

    if(!canViewPage) {
        return (
             <div className="w-full max-w-4xl mx-auto pr-14">
                <PageHeader
                    title="Configure Workflow"
                    backHref="/insurance/settings"
                    backLabel="Back to settings"
                />
                <Card>
                    <CardHeader>
                        <CardTitle>Access Denied</CardTitle>
                        <CardDescription>You do not have permission to view or edit this page.</CardDescription>
                    </CardHeader>
                    <CardContent className="flex justify-center p-8">
                        <ShieldAlert className="h-16 w-16 text-destructive" />
                    </CardContent>
                </Card>
            </div>
        )
    }

    return (
        <div className="w-full max-w-4xl mx-auto pr-14">
            <PageHeader
                title="Configure Workflow"
                backHref="/insurance/settings"
                backLabel="Back to settings"
                actions={
                    canEdit ? (
                        <Button onClick={handleSave} disabled={isSaving}>
                            {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin"/> : <Save className="mr-2 h-4 w-4" />}
                            Save
                        </Button>
                    ) : undefined
                }
            />

            <Card>
                <CardHeader>
                    <CardTitle>Workflow Steps</CardTitle>
                    <CardDescription>
                        {canEdit
                            ? 'Define the approval process, assignees, and turnaround time for each step.'
                            : 'View only. Changing the workflow needs the Insurance Settings Edit permission.'}
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                     {isLoading ? (
                        <div className="space-y-2">
                           <Skeleton className="h-24 w-full" />
                           <Skeleton className="h-24 w-full" />
                           <Skeleton className="h-24 w-full" />
                        </div>
                     ) : (
                        <Accordion type="multiple" className="w-full" defaultValue={steps.map(s => s.id)}>
                            {steps.map((step, index) => (
                                <AccordionItem value={step.id} key={step.id} className="border rounded-md px-4 mb-2 bg-background">
                                    <div className="flex items-center">
                                        <GripVertical className="h-5 w-5 text-muted-foreground cursor-grab" />
                                        <AccordionTrigger className="flex-1 text-base hover:no-underline">
                                            {index + 1}. {step.name}
                                        </AccordionTrigger>
                                        {canEdit && (
                                            <Button variant="ghost" size="icon" aria-label={`Delete step ${step.name}`} onClick={() => handleDeleteStep(step.id)}>
                                                <Trash2 className="h-4 w-4 text-destructive" />
                                            </Button>
                                        )}
                                    </div>
                                    <AccordionContent>
                                        {/* A disabled fieldset turns every input, select and button in the step read-only at once. */}
                                        <fieldset disabled={!canEdit} className="min-w-0">
                                        <div className="space-y-6 p-4 border-t">
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                                <div className="space-y-2">
                                                    <Label htmlFor={`step-name-${step.id}`}>Step Name</Label>
                                                    <Input 
                                                        id={`step-name-${step.id}`}
                                                        value={step.name} 
                                                        onChange={(e) => handleStepChange(step.id, 'name', e.target.value)}
                                                    />
                                                </div>
                                                <div className="space-y-2">
                                                    <Label htmlFor={`tat-${step.id}`}>TAT (in hours)</Label>
                                                    <Input 
                                                        id={`tat-${step.id}`}
                                                        type="number"
                                                        value={step.tat} 
                                                        onChange={(e) => handleStepChange(step.id, 'tat', parseInt(e.target.value) || 0)}
                                                    />
                                                </div>
                                            </div>

                                            <div className="space-y-4">
                                                <Label>Assignment Type</Label>
                                                <RadioGroup
                                                    value={step.assignmentType}
                                                    onValueChange={(value) => handleStepChange(step.id, 'assignmentType', value)}
                                                    className="flex flex-wrap gap-4"
                                                >
                                                    {['User-based', 'Project-based', 'Department-based', 'Amount-based'].map(type => (
                                                        <div key={type} className="flex items-center space-x-2">
                                                            <RadioGroupItem value={type} id={`${step.id}-${type}`} />
                                                            <Label htmlFor={`${step.id}-${type}`} className="font-normal">{type}</Label>
                                                        </div>
                                                    ))}
                                                </RadioGroup>
                                            </div>

                                            {step.assignmentType === 'User-based' && (
                                                <div className="grid grid-cols-2 gap-4">
                                                    <div className="space-y-2">
                                                        <Label>Primary User</Label>
                                                        <Select
                                                            value={Array.isArray(step.assignedTo) ? step.assignedTo[0] || '' : ''}
                                                            onValueChange={(value) => {
                                                                const newAssignedTo = [value, step.assignedTo[1] || ''];
                                                                handleStepChange(step.id, 'assignedTo', newAssignedTo);
                                                            }}
                                                        >
                                                            <SelectTrigger><SelectValue placeholder="Select a user" /></SelectTrigger>
                                                            <SelectContent>
                                                                {users.map(user => (<SelectItem key={user.id} value={user.id}>{personOptionLabel(user)}</SelectItem>))}
                                                            </SelectContent>
                                                        </Select>
                                                    </div>
                                                     <div className="space-y-2">
                                                        <Label>Alternative User</Label>
                                                        <Select
                                                            value={Array.isArray(step.assignedTo) ? (step.assignedTo as string[])[1] || 'none' : 'none'}
                                                            onValueChange={(value) => {
                                                                // Both places are always written: a gap in the list cannot be saved.
                                                                const newAssignedTo = [step.assignedTo[0] || '', value === 'none' ? '' : value];
                                                                handleStepChange(step.id, 'assignedTo', newAssignedTo);
                                                            }}
                                                        >
                                                            <SelectTrigger><SelectValue placeholder="Select a user (optional)" /></SelectTrigger>
                                                            <SelectContent>
                                                                <SelectItem value="none">None</SelectItem>
                                                                {users.map(user => (<SelectItem key={user.id} value={user.id}>{personOptionLabel(user)}</SelectItem>))}
                                                            </SelectContent>
                                                        </Select>
                                                    </div>
                                                </div>
                                            )}

                                            {(step.assignmentType === 'Project-based' || step.assignmentType === 'Department-based') && (
                                                <div className="space-y-2">
                                                    <Label>Assign Users</Label>
                                                    <Card className="mt-2">
                                                        <Table>
                                                            <TableHeader>
                                                                <TableRow>
                                                                    <TableHead>{step.assignmentType === 'Project-based' ? 'Project' : 'Department'}</TableHead>
                                                                    <TableHead>Primary User</TableHead>
                                                                    <TableHead>Alternative User</TableHead>
                                                                </TableRow>
                                                            </TableHeader>
                                                            <TableBody>
                                                                {(step.assignmentType === 'Project-based'
                                                                    ? projects.map(project => ({ id: project.id, label: project.projectName }))
                                                                    : departments.map(department => ({ id: department.id, label: department.name }))
                                                                ).map(item => (
                                                                    <TableRow key={item.id}>
                                                                        <TableCell>{item.label}</TableCell>
                                                                        <TableCell>
                                                                             <Select
                                                                                value={(step.assignedTo as Record<string, { primary: string }>)[item.id]?.primary || ''}
                                                                                onValueChange={(value) => handleAssignmentDetailChange(step.id, item.id, 'primary', value)}
                                                                            >
                                                                                <SelectTrigger><SelectValue placeholder="Select primary user" /></SelectTrigger>
                                                                                <SelectContent>
                                                                                    {users.map(user => (<SelectItem key={user.id} value={user.id}>{personOptionLabel(user)}</SelectItem>))}
                                                                                </SelectContent>
                                                                            </Select>
                                                                        </TableCell>
                                                                         <TableCell>
                                                                             <Select
                                                                                value={(step.assignedTo as Record<string, { alternative?: string }>)[item.id]?.alternative || ''}
                                                                                onValueChange={(value) => handleAssignmentDetailChange(step.id, item.id, 'alternative', value)}
                                                                            >
                                                                                <SelectTrigger><SelectValue placeholder="Select alternative user" /></SelectTrigger>
                                                                                <SelectContent>
                                                                                    {users.map(user => (<SelectItem key={user.id} value={user.id}>{personOptionLabel(user)}</SelectItem>))}
                                                                                </SelectContent>
                                                                            </Select>
                                                                        </TableCell>
                                                                    </TableRow>
                                                                ))}
                                                            </TableBody>
                                                        </Table>
                                                    </Card>
                                                </div>
                                            )}

                                            {step.assignmentType === 'Amount-based' && Array.isArray(step.assignedTo) && (
                                                <div className="space-y-2">
                                                    <Label>Assign Users per Amount Condition</Label>
                                                    <Card className="p-4 mt-2 space-y-4">
                                                        {(step.assignedTo as AmountBasedCondition[]).map(condition => (
                                                            <div key={condition.id} className="grid grid-cols-1 md:grid-cols-4 gap-2 items-center">
                                                                <Select
                                                                    value={condition.type}
                                                                    onValueChange={(value) => handleAmountConditionChange(step.id, condition.id, 'type', value)}
                                                                >
                                                                    <SelectTrigger><SelectValue /></SelectTrigger>
                                                                    <SelectContent>
                                                                        <SelectItem value="Below">Below</SelectItem>
                                                                        <SelectItem value="Between">Between</SelectItem>
                                                                        <SelectItem value="Above">Above</SelectItem>
                                                                    </SelectContent>
                                                                </Select>
                                                                <div className={cn("flex gap-2 items-center", condition.type === 'Between' ? 'col-span-1' : 'col-span-1')}>
                                                                    <Input type="number" value={condition.amount1} onChange={(e) => handleAmountConditionChange(step.id, condition.id, 'amount1', e.target.valueAsNumber || 0)} />
                                                                    {condition.type === 'Between' && <><span>&</span><Input type="number" value={condition.amount2} onChange={(e) => handleAmountConditionChange(step.id, condition.id, 'amount2', e.target.valueAsNumber || 0)} /></>}
                                                                </div>
                                                                <div className="col-span-2 flex gap-2">
                                                                    <Select value={condition.userId} onValueChange={(value) => handleAmountConditionChange(step.id, condition.id, 'userId', value)}><SelectTrigger><SelectValue placeholder="Primary" /></SelectTrigger><SelectContent>{users.map(user => (<SelectItem key={user.id} value={user.id}>{personOptionLabel(user)}</SelectItem>))}</SelectContent></Select>
                                                                    <Select value={condition.alternativeUserId} onValueChange={(value) => handleAmountConditionChange(step.id, condition.id, 'alternativeUserId', value)}><SelectTrigger><SelectValue placeholder="Alternative" /></SelectTrigger><SelectContent>{users.map(user => (<SelectItem key={user.id} value={user.id}>{personOptionLabel(user)}</SelectItem>))}</SelectContent></Select>
                                                                    <Button variant="ghost" size="icon" aria-label="Delete condition" onClick={() => handleDeleteAmountCondition(step.id, condition.id)}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                                                                </div>
                                                            </div>
                                                        ))}
                                                        <Button variant="outline" size="sm" onClick={() => handleAddAmountCondition(step.id)}>
                                                            <Plus className="mr-2 h-4 w-4" /> Add Condition
                                                        </Button>
                                                    </Card>
                                                </div>
                                            )}

                                            <div className="space-y-4">
                                                <div className="flex items-center gap-1.5">
                                                    <Label>Actions</Label>
                                                    <InfoTip label="About actions">
                                                        Approve, Verify and Complete all finish the step and pass the task on; use the word that suits it.
                                                        Reject ends the task. Needs Correction sends it back to the step before.
                                                    </InfoTip>
                                                </div>
                                                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                                                    {STEP_ACTIONS.map(action => (
                                                        <div key={action} className="flex items-center space-x-2">
                                                            <Checkbox
                                                                id={`${step.id}-action-${action}`}
                                                                checked={step.actions.includes(action)}
                                                                onCheckedChange={(checked) => handleActionChange(step.id, action, !!checked)}
                                                            />
                                                            <Label htmlFor={`${step.id}-action-${action}`} className="font-normal">{action}</Label>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                            
                                            <div className="space-y-2">
                                                <Label>Upload</Label>
                                                 <RadioGroup
                                                    value={step.upload}
                                                    onValueChange={(value) => handleStepChange(step.id, 'upload', value)}
                                                    className="flex gap-4"
                                                >
                                                    {['Required', 'Not Required', 'Optional'].map(type => (
                                                        <div key={type} className="flex items-center space-x-2">
                                                            <RadioGroupItem value={type} id={`${step.id}-upload-${type}`} />
                                                            <Label htmlFor={`${step.id}-upload-${type}`} className="font-normal">{type}</Label>
                                                        </div>
                                                    ))}
                                                </RadioGroup>
                                            </div>

                                            {/* Step instructions */}
                                            <div className="space-y-2">
                                                <Label htmlFor={`desc-${step.id}`}>Step Instructions</Label>
                                                <p className="text-xs text-muted-foreground">Shown to the assignee when this step is active.</p>
                                                <Textarea
                                                    id={`desc-${step.id}`}
                                                    value={step.description || ''}
                                                    onChange={(e) => handleStepChange(step.id, 'description', e.target.value)}
                                                    placeholder="Describe what the assignee needs to do at this step..."
                                                    disabled={!canEdit}
                                                    className="resize-none"
                                                    rows={2}
                                                />
                                            </div>

                                            {/* Notifications & Escalation */}
                                            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                                                <div className="space-y-2">
                                                    <Label>Notify on Step Entry</Label>
                                                    <p className="text-xs text-muted-foreground">Users notified when this step becomes active.</p>
                                                    <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-lg border border-border p-2.5">
                                                        {users.length === 0 ? (
                                                            <p className="text-xs text-muted-foreground py-2 text-center">No users available</p>
                                                        ) : (
                                                            users.map((u) => {
                                                                const notifyIds = step.notifyUserIds ?? [];
                                                                const checked = notifyIds.includes(u.id);
                                                                return (
                                                                    <div key={u.id} className="flex items-center space-x-2">
                                                                        <Checkbox
                                                                            id={`notify-${step.id}-${u.id}`}
                                                                            checked={checked}
                                                                            onCheckedChange={(c) => {
                                                                                const current = step.notifyUserIds ?? [];
                                                                                const next = c ? [...current, u.id] : current.filter((id) => id !== u.id);
                                                                                handleStepChange(step.id, 'notifyUserIds', next);
                                                                            }}
                                                                            disabled={!canEdit}
                                                                        />
                                                                        <Label htmlFor={`notify-${step.id}-${u.id}`} className="cursor-pointer font-normal text-sm">{u.name}</Label>
                                                                    </div>
                                                                );
                                                            })
                                                        )}
                                                    </div>
                                                </div>
                                                <div className="space-y-2">
                                                    <Label>TAT Escalation</Label>
                                                    <p className="text-xs text-muted-foreground">Auto-escalate to this user when deadline approaches.</p>
                                                    <Select
                                                        value={step.escalationUserId || 'none'}
                                                        onValueChange={(v) => handleStepChange(step.id, 'escalationUserId', v === 'none' ? '' : v)}
                                                        disabled={!canEdit}
                                                    >
                                                        <SelectTrigger>
                                                            <SelectValue placeholder="Select escalation user" />
                                                        </SelectTrigger>
                                                        <SelectContent>
                                                            <SelectItem value="none">No escalation</SelectItem>
                                                            {users.map((u) => (
                                                                <SelectItem key={u.id} value={u.id}>{personOptionLabel(u)}</SelectItem>
                                                            ))}
                                                        </SelectContent>
                                                    </Select>
                                                    {step.escalationUserId && (
                                                        <div className="space-y-1 pt-1">
                                                            <Label className="text-xs text-muted-foreground">Escalate after % of TAT elapsed</Label>
                                                            <div className="flex items-center gap-2">
                                                                <Input
                                                                    type="number" min={10} max={100} step={10}
                                                                    value={step.escalationThreshold ?? 80}
                                                                    onChange={(e) => handleStepChange(step.id, 'escalationThreshold', Number(e.target.value))}
                                                                    disabled={!canEdit}
                                                                    className="w-20"
                                                                />
                                                                <span className="text-sm text-muted-foreground">%</span>
                                                                <span className="text-xs text-muted-foreground">
                                                                    = after {Math.round(((step.escalationThreshold ?? 80) * step.tat) / 100)}h of {step.tat}h
                                                                </span>
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                        </fieldset>
                                    </AccordionContent>
                                </AccordionItem>
                            ))}
                        </Accordion>
                     )}

                    {canEdit && (
                        <Button variant="outline" onClick={handleAddStep}>
                            <Plus className="mr-2 h-4 w-4" /> Add Step
                        </Button>
                    )}
                </CardContent>
            </Card>
        </div>
    );
}
