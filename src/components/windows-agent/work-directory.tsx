'use client';

/**
 * The work directory: the shared list of clients, site managers and vendors the Work calls screen
 * dials from. Anybody signed in may search it there; keeping it needs Devices Edit, as its API does.
 */

import { useMemo, useState } from 'react';
import { BookUser, Download, Plus } from 'lucide-react';

import { HrAccessDenied, HrDataList, HrLoader, type HrListColumn } from '@/components/hr/hr-ui';
import { Figure, FigureStrip } from '@/components/server-monitoring/figures';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { FilterBar } from '@/components/shared/filter-bar';
import { FormDialog } from '@/components/shared/form-dialog';
import { TableCard } from '@/components/shared/table-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { WINDOWS_AGENT_RESOURCES, canExport, canManageDevices } from '@/lib/windows-agent-permissions';
import { fetchWorkContacts, removeWorkContact, saveWorkContact } from '@/lib/windows-agent-service';
import { WORK_CONTACT_TYPES, isDialableMobile, normalizeMobile, type WorkContact, type WorkContactType } from '@/lib/work-calls-model';
import { exportRegister } from './export';
import { useWindowsAgent, useWindowsAgentAction, useWindowsAgentQuery } from './hooks';
import { AgentHeader, EmptyRows, LoadFailed, Notice, Value } from './ui';
import { CONTACT_TYPE_LABELS } from './work-contact-types';

/** The most the server sends at once. */
const DIRECTORY_LIMIT = 2000;
const NAMED_TYPES: WorkContactType[] = ['CLIENT', 'SITE_MANAGER', 'VENDOR', 'CONTRACTOR'];

export function WorkDirectoryPage() {
  const { viewer, loading } = useWindowsAgent();
  const { run, pending } = useWindowsAgentAction();
  const [search, setSearch] = useState('');
  const [type, setType] = useState<WorkContactType | 'all'>('all');
  const [editing, setEditing] = useState<WorkContact | 'new' | null>(null);
  const [removing, setRemoving] = useState<WorkContact | null>(null);

  const allowed = canManageDevices(viewer);
  const directory = useWindowsAgentQuery('Loading the work directory', fetchWorkContacts, [], { enabled: allowed && !loading });
  const contacts = useMemo(() => directory.data?.contacts ?? [], [directory.data]);

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const digits = normalizeMobile(needle);
    return contacts.filter(
      (contact) =>
        (type === 'all' || contact.contactType === type) &&
        (!needle ||
          (digits.length >= 4 && (contact.mobileNormalized ?? '').includes(digits)) ||
          [contact.name, contact.company, contact.designation, contact.email, contact.department].some((value) => (value ?? '').toLowerCase().includes(needle))),
    );
  }, [contacts, search, type]);

  if (loading) return <HrLoader label="Loading the work directory" />;
  if (!allowed) return <HrAccessDenied what="the work directory" />;

  const countOf = (wanted: WorkContactType) => contacts.filter((contact) => contact.contactType === wanted).length;

  const columns: HrListColumn<WorkContact>[] = [
    { header: 'Name', mobile: 'title', cell: (contact) => <span className="font-medium">{contact.name}</span> },
    { header: 'Company', mobile: 'detail', cell: (contact) => <Value>{contact.company}</Value> },
    { header: 'Designation', mobile: 'detail', cell: (contact) => <Value>{contact.designation}</Value> },
    { header: 'Mobile', mobile: 'detail', cell: (contact) => <span className="whitespace-nowrap tabular-nums">{contact.mobile}</span> },
    { header: 'Email', className: 'hidden xl:table-cell', mobile: 'detail', cell: (contact) => <Value>{contact.email}</Value> },
    { header: 'Department', className: 'hidden lg:table-cell', mobile: 'detail', cell: (contact) => <Value>{contact.department}</Value> },
    { header: 'Type', mobile: 'aside', cell: (contact) => <Badge variant="neutral">{CONTACT_TYPE_LABELS[contact.contactType] ?? contact.contactType}</Badge> },
    {
      header: '',
      align: 'right',
      mobile: 'footer',
      cell: (contact) => (
        <span className="flex items-center justify-end gap-1.5">
          <Button size="sm" variant="outline" onClick={() => setEditing(contact)}>
            Edit
          </Button>
          <Button size="sm" variant="ghost" className="text-destructive" disabled={pending} onClick={() => setRemoving(contact)}>
            Remove
          </Button>
        </span>
      ),
    },
  ];

  const download = () =>
    run('Excel file ready', () =>
      exportRegister({
        file: 'sel-live-work-directory',
        title: 'Work directory',
        columns: [
          { header: 'Name', key: 'name', width: 28 },
          { header: 'Company', key: 'company', width: 28 },
          { header: 'Designation', key: 'designation', width: 24 },
          { header: 'Mobile', key: 'mobile', width: 18 },
          { header: 'Email', key: 'email', width: 30 },
          { header: 'Department', key: 'department', width: 20 },
          { header: 'Type', key: 'type', width: 16 },
        ],
        rows: rows.map((contact) => ({
          name: contact.name,
          company: contact.company ?? '',
          designation: contact.designation ?? '',
          mobile: contact.mobile,
          email: contact.email ?? '',
          department: contact.department ?? '',
          type: CONTACT_TYPE_LABELS[contact.contactType] ?? contact.contactType,
        })),
        covers: { Type: type === 'all' ? 'All' : CONTACT_TYPE_LABELS[type], Search: search.trim() || 'None' },
        madeBy: viewer.userName,
      }),
    );

  return (
    <div className="space-y-4">
      <AgentHeader
        title="Work directory"
        icon={BookUser}
        actions={
          <Button size="sm" onClick={() => setEditing('new')} disabled={!directory.data}>
            <Plus className="mr-2 h-4 w-4" aria-hidden />
            Add contact
          </Button>
        }
      />

      {directory.error ? <LoadFailed error={directory.error} onRetry={directory.refresh} /> : null}

      {directory.loading ? (
        <HrLoader />
      ) : directory.data ? (
        <>
          <FigureStrip label="Contacts by type" columns={6}>
            <Figure label="Contacts" value={contacts.length.toLocaleString('en-IN')} />
            {NAMED_TYPES.map((entry) => (
              <Figure key={entry} label={`${CONTACT_TYPE_LABELS[entry]}s`} value={countOf(entry).toLocaleString('en-IN')} />
            ))}
            <Figure label="All other types" value={contacts.filter((contact) => !NAMED_TYPES.includes(contact.contactType)).length.toLocaleString('en-IN')} />
          </FigureStrip>

          {contacts.length >= DIRECTORY_LIMIT ? (
            <Notice title={`Only ${DIRECTORY_LIMIT.toLocaleString('en-IN')} contacts are shown`}>The directory holds more than can be read at once, so some are missing here and on people’s phones.</Notice>
          ) : null}

          <TableCard
            title="Contacts"
            icon={BookUser}
            count={rows.length}
            total={contacts.length}
            noun="contact"
            descriptionAs="info"
            description="Everybody signed in can search this list on the Work calls page and dial from it. A number can be in the list once. Removing a contact keeps the calls already made to it; adding the same number again brings the contact back."
            toolbar={
              <FilterBar
                search={{ value: search, onChange: setSearch, placeholder: 'Name, company or number' }}
                activeCount={type === 'all' ? 0 : 1}
                onClear={() => {
                  setSearch('');
                  setType('all');
                }}
                actions={
                  canExport(viewer, WINDOWS_AGENT_RESOURCES.devices) ? (
                    <Button variant="outline" size="sm" onClick={download} disabled={!rows.length || pending}>
                      <Download className="mr-2 h-4 w-4" aria-hidden />
                      Export
                    </Button>
                  ) : null
                }
              >
                <Select value={type} onValueChange={(value) => setType(value as WorkContactType | 'all')}>
                  <SelectTrigger aria-label="Type" className="text-left">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All types</SelectItem>
                    {WORK_CONTACT_TYPES.map((entry) => (
                      <SelectItem key={entry} value={entry}>
                        {CONTACT_TYPE_LABELS[entry]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FilterBar>
            }
          >
            <HrDataList
              rows={rows}
              columns={columns}
              dense
              frameless
              empty={
                contacts.length ? (
                  <EmptyRows title="No contact matches">Clear the search or choose another type.</EmptyRows>
                ) : (
                  <EmptyRows
                    title="The directory is empty"
                    action={
                      <Button size="sm" onClick={() => setEditing('new')}>
                        Add the first contact
                      </Button>
                    }
                  >
                    Add the clients, site managers and vendors people ring from site. They can then dial them from the Work calls page.
                  </EmptyRows>
                )
              }
            />
          </TableCard>
        </>
      ) : null}

      {editing ? (
        <ContactDialog
          key={editing === 'new' ? 'new' : editing.id}
          contact={editing === 'new' ? null : editing}
          contacts={contacts}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            directory.refresh();
          }}
        />
      ) : null}

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        destructive
        title={`Remove ${removing?.name ?? 'this contact'}?`}
        description="People will no longer find this contact on the Work calls page. Calls already made to it stay on the record."
        confirmLabel="Remove"
        onConfirm={async () => {
          if (!removing) return;
          // Thrown so the dialog stays open; `run` has already said what went wrong.
          if (!(await run('Contact removed', () => removeWorkContact(removing.id)))) throw new Error('not removed');
          directory.refresh();
        }}
      />
    </div>
  );
}

/* ── one contact ─────────────────────────────────────────────────────────────────────────────── */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function ContactDialog({ contact, contacts, onClose, onSaved }: { contact: WorkContact | null; contacts: readonly WorkContact[]; onClose: () => void; onSaved: () => void }) {
  const { departments } = useWindowsAgent();
  const { run, pending } = useWindowsAgentAction();
  const [name, setName] = useState(contact?.name ?? '');
  const [mobile, setMobile] = useState(contact?.mobile ?? '');
  const [contactType, setContactType] = useState<WorkContactType>(contact?.contactType ?? 'CLIENT');
  const [company, setCompany] = useState(contact?.company ?? '');
  const [designation, setDesignation] = useState(contact?.designation ?? '');
  const [email, setEmail] = useState(contact?.email ?? '');
  const [department, setDepartment] = useState(contact?.department ?? '');

  const number = normalizeMobile(mobile);
  const holder = number ? contacts.find((entry) => entry.id !== contact?.id && normalizeMobile(entry.mobile) === number) : undefined;
  // Said once something has been typed; an empty form is not yet a mistake, only not ready to save.
  const mobileProblem = !mobile.trim() ? null : !isDialableMobile(mobile) ? 'Too short to dial: a number has at least six digits.' : holder ? `Already in the directory as ${holder.name}.` : null;
  const emailProblem = email.trim() && !EMAIL.test(email.trim()) ? 'This is not an email address.' : null;
  const ready = Boolean(name.trim() && mobile.trim()) && !mobileProblem && !emailProblem;

  const save = async () => {
    const saved = await run(contact ? 'Contact saved' : 'Contact added', () =>
      saveWorkContact({
        ...(contact ? { contactId: contact.id } : {}),
        name: name.trim(),
        mobile: mobile.trim(),
        contactType,
        company: company.trim() || null,
        designation: designation.trim() || null,
        email: email.trim() || null,
        department: department.trim() || null,
      }),
    );
    if (saved) onSaved();
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={contact ? 'Edit contact' : 'Add contact'}
      size="lg"
      onSubmit={save}
      submitLabel={contact ? 'Save' : 'Add contact'}
      submitting={pending}
      submitDisabled={!ready}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field id="wd-name" label="Name" required>
          <Input id="wd-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required autoFocus />
        </Field>
        <Field id="wd-mobile" label="Mobile" required problem={mobileProblem}>
          <Input id="wd-mobile" type="tel" inputMode="tel" value={mobile} onChange={(event) => setMobile(event.target.value)} maxLength={40} required placeholder="98765 43210" aria-invalid={mobileProblem !== null} aria-describedby={mobileProblem ? 'wd-mobile-problem' : undefined} />
        </Field>
        <Field id="wd-type" label="Type">
          <Select value={contactType} onValueChange={(value) => setContactType(value as WorkContactType)}>
            <SelectTrigger id="wd-type" className="text-left">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {WORK_CONTACT_TYPES.map((entry) => (
                <SelectItem key={entry} value={entry}>
                  {CONTACT_TYPE_LABELS[entry]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field id="wd-company" label="Company">
          <Input id="wd-company" value={company} onChange={(event) => setCompany(event.target.value)} maxLength={120} />
        </Field>
        <Field id="wd-designation" label="Designation">
          <Input id="wd-designation" value={designation} onChange={(event) => setDesignation(event.target.value)} maxLength={120} />
        </Field>
        <Field id="wd-email" label="Email" problem={emailProblem}>
          <Input id="wd-email" type="text" inputMode="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={160} aria-invalid={emailProblem !== null} aria-describedby={emailProblem ? 'wd-email-problem' : undefined} />
        </Field>
        <Field id="wd-department" label="Department">
          <Input id="wd-department" value={department} onChange={(event) => setDepartment(event.target.value)} maxLength={80} list="wd-departments" />
          <datalist id="wd-departments">
            {departments.map((entry) => (
              <option key={entry.id} value={entry.name} />
            ))}
          </datalist>
        </Field>
      </div>
    </FormDialog>
  );
}

function Field({ id, label, required = false, problem = null, children }: { id: string; label: string; required?: boolean; problem?: string | null; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>
        {label}
        {required ? <span className="text-destructive"> *</span> : null}
      </Label>
      {children}
      {problem ? (
        <p id={`${id}-problem`} className="text-xs text-destructive" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
