

'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { AlertTriangle, Save, ShieldAlert, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/lib/firebase';
import { collection, getDocs, doc, getDoc, setDoc } from 'firebase/firestore';
import type { Department, SerialNumberConfig } from '@/lib/types';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useExpensesActor } from '@/components/expenses/use-expenses-actor';
import { useAuth } from '@/components/auth/AuthProvider';
import { diffFields, logUserActivity } from '@/lib/activity-logger';
import { departmentsSharingSeries } from '@/lib/expenses-import';
import { LoadError } from '@/components/expenses/load-error';

const initialConfigState: SerialNumberConfig = {
    prefix: '',
    format: '',
    suffix: '',
    startingIndex: 1,
};

export default function DepartmentSerialNoPage() {
  const { toast } = useToast();
  const { user } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { may } = useExpensesActor();

  const [departments, setDepartments] = useState<Department[]>([]);
  const [configs, setConfigs] = useState<Record<string, SerialNumberConfig>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [savingStates, setSavingStates] = useState<Record<string, boolean>>({});
  /** The series on record. A department without one cannot raise requests, so it shares with nobody. */
  const [savedConfigs, setSavedConfigs] = useState<Record<string, SerialNumberConfig>>({});
  /**
   * The index each department's series stood at when this page read it, so a save can tell an index
   * the administrator actually typed from one that is merely the figure the page happens to be
   * showing. Raising a request moves the counter on; writing the page's copy back would rewind it.
   */
  const loadedIndexRef = useRef<Record<string, number | undefined>>({});

  const canViewPage = can('View', 'Expenses.Settings');
  /**
   * The series is set per department, and so is the authority for it: `manage-serials` is
   * department-scoped, so each card asks about its own department. Unconfigured, every card gets
   * the one `Edit Serial Nos` answer this replaced.
   */
  const editDecisionFor = (deptId: string) => may('manage-serials', { departmentId: deptId });

  useEffect(() => {
    if (isAuthLoading) return;

    if (canViewPage) {
        fetchDepartmentsAndConfigs();
    } else {
        setIsLoading(false);
    }
  }, [isAuthLoading, canViewPage]);

  const fetchDepartmentsAndConfigs = async () => {
      setIsLoading(true);
      setLoadFailed(false);
      try {
        const deptSnapshot = await getDocs(collection(db, 'departments'));
        const depts = deptSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Department));
        setDepartments(depts);

        const onRecord: Record<string, SerialNumberConfig> = {};
        const configPromises = depts.map(async (dept) => {
          const configDocRef = doc(db, 'departmentSerialConfigs', dept.id);
          const configDocSnap = await getDoc(configDocRef);
          if (configDocSnap.exists()) {
            onRecord[dept.id] = configDocSnap.data() as SerialNumberConfig;
            return { [dept.id]: onRecord[dept.id] };
          }
          return { [dept.id]: { ...initialConfigState, prefix: `${dept.name.substring(0,3).toUpperCase()}/` } };
        });

        const results = await Promise.all(configPromises);
        const newConfigs = results.reduce((acc, current) => ({ ...acc, ...current }), {});
        setConfigs(newConfigs);
        setSavedConfigs(onRecord);
        loadedIndexRef.current = Object.fromEntries(
          Object.entries(newConfigs as Record<string, SerialNumberConfig>).map(([id, config]) => [id, config.startingIndex]),
        );

      } catch (error) {
        console.error("Error fetching data:", error);
        setLoadFailed(true);
      }
      setIsLoading(false);
    };

  const handleConfigChange = (deptId: string, field: keyof SerialNumberConfig, value: string | number) => {
    setConfigs(prev => ({
      ...prev,
      [deptId]: {
        ...prev[deptId],
        [field]: value
      }
    }));
  };

  const namesOf = (ids: readonly string[]) =>
    ids.map(id => departments.find(dept => dept.id === id)?.name ?? id).join(', ');

  const handleSaveConfig = async (deptId: string, deptName: string) => {
    if (!user) return;
    // The disabled button is a courtesy; this is the gate.
    const decision = editDecisionFor(deptId);
    if (!decision.allowed) {
      toast({ title: 'Not allowed', description: decision.reason, variant: 'destructive' });
      return;
    }
    setSavingStates(prev => ({ ...prev, [deptId]: true }));
    try {
      const ref = doc(db, 'departmentSerialConfigs', deptId);
      // Read fresh rather than trusting what this page loaded: raising a request moves the index on,
      // and the log should record what this save really changed.
      const beforeSnap = await getDoc(ref);
      const before = beforeSnap.exists() ? (beforeSnap.data() as SerialNumberConfig) : null;
      // An index the administrator did not touch keeps whatever the series has reached since this
      // page loaded. Writing the loaded figure back would rewind the counter over every request
      // raised in the meantime — so changing a prefix would hand out numbers already in use.
      const draft = configs[deptId];
      const untouched = before !== null && draft.startingIndex === loadedIndexRef.current[deptId];
      // Never `undefined` and never NaN: `allocateRequestNos` silently restarts the series at 1 for
      // anything that is not a finite number, which would hand out numbers already in use.
      const liveIndex = before?.startingIndex;
      const index = Number(untouched && liveIndex !== undefined ? liveIndex : draft.startingIndex);
      const after: SerialNumberConfig = {
        ...draft,
        prefix: draft.prefix ?? '',
        format: draft.format ?? '',
        suffix: draft.suffix ?? '',
        startingIndex: Number.isFinite(index) && index >= 1 ? Math.floor(index) : 1,
      };
      // Read fresh, as another department's series may have been set since this page loaded.
      const others = await Promise.all(departments.map(dept => getDoc(doc(db, 'departmentSerialConfigs', dept.id))));
      const onRecord = Object.fromEntries(
        others.filter(entry => entry.exists()).map(entry => [entry.id, entry.data() as SerialNumberConfig]),
      );
      setSavedConfigs(onRecord);
      const sharedWith = departmentsSharingSeries(deptId, after, onRecord);
      if (sharedWith.length) {
        toast({
          title: 'Another department has this series',
          description: `${namesOf(sharedWith)} already number${sharedWith.length === 1 ? 's' : ''} requests this way, so both would hand out the same numbers. Change the prefix, format or suffix. Nothing was saved.`,
          variant: 'destructive',
          duration: 10000,
        });
        return;
      }
      await setDoc(ref, after);
      setSavedConfigs(prev => ({ ...prev, [deptId]: after }));
      loadedIndexRef.current[deptId] = after.startingIndex;
      if (untouched && after.startingIndex !== draft.startingIndex) {
        setConfigs(prev => ({ ...prev, [deptId]: { ...prev[deptId], startingIndex: after.startingIndex } }));
      }
      const changes = diffFields(before, after);
      await logUserActivity({
          userId: user.id,
          userName: user.name,
          userEmail: user.email,
          module: 'Expenses',
          action: 'Update Department Serial No. Config',
          details: { department: deptName, config: after, changes, isNew: !before },
          recordId: deptId,
          recordRef: deptName,
      });
      toast({ title: 'Success', description: `Configuration for ${deptName} saved.` });
    } catch (error) {
      console.error("Error saving config:", error);
      toast({ title: 'Error', description: 'Failed to save configuration.', variant: 'destructive' });
    } finally {
        setSavingStates(prev => ({ ...prev, [deptId]: false }));
    }
  };
  
  if (isAuthLoading || (isLoading && canViewPage)) {
    return (
      <div className="w-full">
        <Skeleton className="h-10 w-96 mb-6" />
        <div className="space-y-6">
            {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-48 w-full" />)}
        </div>
      </div>
    );
  }

  if (!canViewPage) {
    return (
      <div className="w-full">
        <PageHeader title="Department-wise Serial Number" backHref="/expenses/settings" backLabel="Back to settings" />
        <Card>
            <CardHeader><CardTitle>Access Denied</CardTitle><CardDescription>You do not have permission to view this page.</CardDescription></CardHeader>
            <CardContent className="flex justify-center p-8"><ShieldAlert className="h-16 w-16 text-destructive" /></CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="w-full">
      <PageHeader title="Department-wise Serial Number" backHref="/expenses/settings" backLabel="Back to settings" />

      <div className="space-y-6">
        {loadFailed ? (
          <LoadError what="The departments and their series" onRetry={() => void fetchDepartmentsAndConfigs()} />
        ) : departments.length > 0 ? (
          departments.map((dept) => {
            const editDecision = editDecisionFor(dept.id);
            const canEdit = editDecision.allowed;
            const sharedWith = configs[dept.id] ? departmentsSharingSeries(dept.id, configs[dept.id], savedConfigs) : [];
            return (
            <Card key={dept.id}>
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle>{dept.name}</CardTitle>
                  <CardDescription>Configure serial numbers for the {dept.name} department.</CardDescription>
                </div>
                <Button
                  onClick={() => handleSaveConfig(dept.id, dept.name)}
                  disabled={!canEdit || savingStates[dept.id]}
                  title={canEdit ? undefined : editDecision.reason}
                >
                    {savingStates[dept.id] ? <Loader2 className="mr-2 h-4 w-4 animate-spin"/> : <Save className="mr-2 h-4 w-4" />}
                     Save
                </Button>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                  <div className="space-y-1">
                      <Label htmlFor={`prefix-${dept.id}`} className="text-sm font-normal text-muted-foreground">Prefix</Label>
                      <Input 
                          id={`prefix-${dept.id}`}
                          value={configs[dept.id]?.prefix || ''}
                          onChange={(e) => handleConfigChange(dept.id, 'prefix', e.target.value)}
                          disabled={!canEdit}
                      />
                  </div>
                  <div className="space-y-1">
                      <Label htmlFor={`format-${dept.id}`} className="text-sm font-normal text-muted-foreground">Format</Label>
                      <Input 
                          id={`format-${dept.id}`}
                          value={configs[dept.id]?.format || ''}
                          onChange={(e) => handleConfigChange(dept.id, 'format', e.target.value)}
                          disabled={!canEdit}
                      />
                  </div>
                  <div className="space-y-1">
                      <Label htmlFor={`suffix-${dept.id}`} className="text-sm font-normal text-muted-foreground">Suffix</Label>
                      <Input 
                          id={`suffix-${dept.id}`}
                          value={configs[dept.id]?.suffix || ''}
                          onChange={(e) => handleConfigChange(dept.id, 'suffix', e.target.value)}
                          disabled={!canEdit}
                      />
                  </div>
                  <div className="space-y-1">
                      <Label htmlFor={`index-${dept.id}`} className="text-sm font-normal text-muted-foreground">Index</Label>
                      <Input 
                          id={`index-${dept.id}`}
                          type="number"
                          value={configs[dept.id]?.startingIndex || 1}
                          onChange={(e) => handleConfigChange(dept.id, 'startingIndex', parseInt(e.target.value, 10) || 1)}
                          disabled={!canEdit}
                      />
                  </div>
                </div>
                {sharedWith.length > 0 && (
                  <p className="mt-3 flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400" role="status">
                    <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {namesOf(sharedWith)} {sharedWith.length === 1 ? 'has' : 'have'} the same series, so two requests could get the same number. Change the prefix, format or suffix.
                  </p>
                )}
              </CardContent>
            </Card>
            );
          })
        ) : (
          <Card>
            <CardContent className="text-center p-12">
              <p className="text-muted-foreground">No departments found.</p>
              <Link href="/settings/department">
                <Button variant="link">Add a department to get started</Button>
              </Link>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
