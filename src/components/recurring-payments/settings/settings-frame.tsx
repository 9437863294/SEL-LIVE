'use client';

/**
 * The frame every Recurring Payments settings page opens in: access, loading, the header with its way
 * back, and one line for people who may look but not change. Sections come from the app's settings kit
 * (`components/settings/settings-ui`).
 */

import type { ReactNode } from 'react';
import { Loader2, Save, type LucideIcon } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { PageAccessDenied } from '@/components/shared/module-shell';
import { InfoTip } from '@/components/shared/info-tip';
import { StatusBadge } from '@/components/shared/status-badge';
import { SettingsNotice, SettingsPage, SettingsPageSkeleton } from '@/components/settings/settings-ui';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { useAuthorization } from '@/hooks/useAuthorization';

export const RP_SETTINGS_HREF = '/recurring-payments/settings';

export function RpSettingsPage({
  title,
  icon,
  badge,
  actions,
  loading = false,
  failed = false,
  readOnly,
  allowed,
  children,
}: {
  title: string;
  icon: LucideIcon;
  badge?: ReactNode;
  actions?: ReactNode;
  loading?: boolean;
  /** The stored settings could not be read: said above the page, whose Save is then held back. */
  failed?: boolean;
  /** Shown when the person may only look: what they would need. */
  readOnly?: string | false;
  /** Overrides the default gate (View on Settings). */
  allowed?: boolean;
  children: ReactNode;
}) {
  const { can, isLoading } = useAuthorization();
  if (isLoading || loading) return <SettingsPageSkeleton />;
  const open = allowed ?? can('View', 'Recurring Payments.Settings');
  return (
    <SettingsPage>
      <PageHeader
        icon={icon}
        title={title}
        badge={badge}
        backHref={RP_SETTINGS_HREF}
        backLabel="Back to settings"
        breadcrumbs={[
          { label: 'Recurring Payments', href: '/recurring-payments' },
          { label: 'Settings', href: RP_SETTINGS_HREF },
        ]}
        actions={open ? actions : undefined}
      />
      {!open ? (
        <PageAccessDenied message="You do not have permission to view this Recurring Payments setting." />
      ) : (
        <>
          {failed && (
            <SettingsNotice tone="danger" title="The saved settings could not be read">
              What is shown below may be the defaults. Saving is off so the live settings are not overwritten. Reload the page to try again.
            </SettingsNotice>
          )}
          {readOnly && <SettingsNotice>{readOnly}</SettingsNotice>}
          {children}
        </>
      )}
    </SettingsPage>
  );
}

/** A labelled control. The label is tied to it by `htmlFor`; the explanation sits behind an (i). */
export function RpField({
  label,
  htmlFor,
  info,
  required,
  error,
  className,
  children,
}: {
  label: string;
  htmlFor?: string;
  info?: ReactNode;
  required?: boolean;
  /** Live feedback under the control. */
  error?: string | null;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className ?? 'min-w-0'}>
      <div className="mb-1.5 flex items-center gap-1.5">
        <Label htmlFor={htmlFor}>
          {label}
          {required && <span className="text-destructive"> *</span>}
        </Label>
        {info && <InfoTip label={`About ${label.toLowerCase()}`}>{info}</InfoTip>}
      </div>
      {children}
      {error && <p className="mt-1 text-xs text-rose-700" role="alert">{error}</p>}
    </div>
  );
}

/** A page's Undo and Save, for its header. Undo appears once there is something to undo. */
export function SaveActions({
  dirty,
  saving,
  disabled = false,
  onSave,
  onReset,
  label = 'Save',
}: {
  dirty: boolean;
  saving: boolean;
  /** Held back for another reason: a failed read, something to correct. */
  disabled?: boolean;
  onSave: () => void;
  onReset: () => void;
  label?: string;
}) {
  return (
    <>
      {dirty && <Button type="button" variant="outline" onClick={onReset} disabled={saving}>Undo changes</Button>}
      <Button type="button" onClick={onSave} disabled={!dirty || saving || disabled}>
        {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="mr-2 h-4 w-4" aria-hidden="true" />}
        {label}
      </Button>
    </>
  );
}

/** Beside the title while an edit waits to be saved. */
export const UnsavedBadge = ({ show }: { show: boolean }) => (show ? <StatusBadge tone="warning">Not saved</StatusBadge> : null);
