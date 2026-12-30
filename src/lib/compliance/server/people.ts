import 'server-only';

/**
 * Who the registers are about. Names and identity details come from the greytHR mirror (`employees`,
 * and `employeeSensitive` for identity numbers); what greytHR does not hold is typed here and kept in
 * `compliancePeople`. A value typed here wins. Nothing is ever written back to the mirror.
 *
 * A labourer is not in greytHR at all: their `compliancePeople` record is the whole of them, under an
 * id no employee can have.
 */

import { hasPersonValue, maskAadhaar, personSex } from '../person';
import { personPatchSchema } from '../schemas';
import { isLabourId, PERSON_FIELDS, PERSON_LABEL, type CompliancePerson, type LabourProfile, type PersonField } from '../types';
import { isEmployeeMasterRecord, type EmployeeSensitiveDetail, type SyncedEmployee } from '@/lib/greythr';
import { clean, col, ComplianceError, db, logAfter, need, parse, records, stampEdit, stampNew, type ComplianceContext } from './context';

export interface PersonFacts {
  employeeId: string;
  employeeNo: string;
  name: string;
  designation: string;
  department: string;
  employmentState: string;
  /** Added here rather than coming from greytHR. */
  labour: boolean;
  /** greytHR's value of each field, '' when it has none. */
  greythr: Record<PersonField, string>;
  /** Typed here. */
  typed: Partial<Record<PersonField, string>>;
  /** What the registers print. */
  value: Record<PersonField, string>;
}

const NOTHING = Object.fromEntries(PERSON_FIELDS.map((field) => [field, ''])) as Record<PersonField, string>;
const text = (value: unknown) => (value === null || value === undefined ? '' : String(value).trim());
const isoDay = (value: unknown) => { const day = text(value).slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : ''; };

function greythrValues(employee: Partial<SyncedEmployee>, sensitive: Partial<EmployeeSensitiveDetail>): Record<PersonField, string> {
  const home = sensitive.addresses?.permanentaddress ?? sensitive.addresses?.presentaddress;
  return {
    father: text(sensitive.statutory?.fatherName), sex: personSex(text(employee.gender)), dob: isoDay(employee.dateOfBirth), doj: isoDay(employee.dateOfJoin),
    esiNo: text(sensitive.pf?.esiNumber), uan: text(sensitive.pf?.uan), bamsId: '', aadhaar: text(sensitive.identities?.AADHAR?.documentNo).replace(/\s+/g, ''),
    caste: '', location: text(employee.location), workType: '', village: '', policeStation: '', district: '',
    address: [home?.line1, home?.line2, home?.line3, home?.city, home?.state, home?.pin].map(text).filter(Boolean).join(', '),
  };
}

/** Everything the registers print about these people, keyed by employee id. Someone missing from the mirror is left out. */
export async function peopleFacts(context: ComplianceContext, employeeIds: readonly string[]): Promise<Map<string, PersonFacts>> {
  const ids = [...new Set(employeeIds)];
  const facts = new Map<string, PersonFacts>();
  if (!ids.length) return facts;
  // `getAll` refuses an empty list, and takes no more than a few hundred comfortably.
  const read = async (collection: FirebaseFirestore.CollectionReference) => {
    const out = new Map<string, FirebaseFirestore.DocumentData>();
    for (let at = 0; at < ids.length; at += 200) for (const doc of await db().getAll(...ids.slice(at, at + 200).map((id) => collection.doc(id)))) if (doc.exists) out.set(doc.id, doc.data()!);
    return out;
  };
  const [employees, sensitive, typed] = await Promise.all([read(db().collection('employees')), read(db().collection('employeeSensitive')), read(col('people'))]);
  for (const id of ids) {
    const stored = typed.get(id) as CompliancePerson | undefined;
    const own = stored?.organizationId === context.organizationId ? stored : undefined;
    const fields = own?.fields ?? {};
    if (isLabourId(id)) {
      if (own?.labour) facts.set(id, { employeeId: id, employeeNo: own.labour.labourNo, name: own.labour.name, designation: own.labour.designation, department: '', employmentState: '', labour: true, greythr: NOTHING, typed: fields, value: { ...NOTHING, ...fields } });
      continue;
    }
    const employee = employees.get(id);
    if (!employee) continue;
    const greythr = greythrValues(employee as Partial<SyncedEmployee>, (sensitive.get(id) ?? {}) as Partial<EmployeeSensitiveDetail>);
    facts.set(id, {
      employeeId: id, employeeNo: text(employee.employeeNo) || id, name: text(employee.name), designation: text(employee.designation), department: text(employee.department), employmentState: text(employee.employmentState), labour: false,
      greythr, typed: fields, value: Object.fromEntries(PERSON_FIELDS.map((field) => [field, hasPersonValue(fields[field]) ? fields[field]! : greythr[field]])) as Record<PersonField, string>,
    });
  }
  return facts;
}

/* ── labourers ── */

type Labourer = CompliancePerson & { labour: LabourProfile };
const labourers = (all: readonly CompliancePerson[]) => all.filter((entry): entry is Labourer => isLabourId(entry.id) && Boolean(entry.labour));
const nextLabourNo = (all: readonly Labourer[]) => `L-${String(Math.max(0, ...all.map((entry) => Number(/^L-(\d{1,6})$/i.exec(entry.labour.labourNo)?.[1] ?? 0))) + 1).padStart(3, '0')}`;

/**
 * A labourer's number, checked: the registers and the bank's sheet tell people apart by it, so no
 * other labourer and no employee may have it. One Aadhaar number is one labourer. Runs in the
 * transaction that saves them, so two people adding at once cannot be given the same number.
 */
export async function labourNoFor(tx: FirebaseFirestore.Transaction, context: ComplianceContext, id: string, asked: string, aadhaar: string | undefined): Promise<string> {
  const all = labourers((await tx.get(col('people').where('organizationId', '==', context.organizationId))).docs.map((doc) => ({ ...(doc.data() as CompliancePerson), id: doc.id })));
  const others = all.filter((entry) => entry.id !== id);
  const number = asked || nextLabourNo(all);
  const taken = others.find((entry) => entry.labour.labourNo.toLowerCase() === number.toLowerCase());
  const refuse = (field: string, message: string) => { throw new ComplianceError(message, 409, { [field]: message }); };
  if (taken) refuse('labour.labourNo', `${number} is already ${taken.labour.name}'s number.`);
  const employee = (await tx.get(db().collection('employees').where('employeeNo', '==', number).limit(1))).docs[0];
  if (employee) refuse('labour.labourNo', `${number} is an employee's number (${text(employee.data().name)}).`);
  const same = aadhaar ? others.find((entry) => entry.fields.aadhaar === aadhaar) : undefined;
  if (same) refuse('details.aadhaar', `That Aadhaar number is already on ${same.labour.name}, ${same.labour.labourNo}.`);
  return number;
}

/** The people picker: everyone in the mirror and every labourer added so far, people still working first. */
export async function employeeList(context: ComplianceContext) {
  need(context, 'setup');
  const [snapshot, own] = await Promise.all([db().collection('employees').select('name', 'employeeNo', 'designation', 'department', 'location', 'employmentState', 'status', 'salaryMonth').get(), records<CompliancePerson>(context, 'people')]);
  const labour = labourers(own);
  const fromHere = labour.map(({ id, labour: who, fields }) => ({ id, employeeNo: who.labourNo, name: who.name, designation: who.designation, department: '', location: fields.location ?? '', working: true, labour: true }));
  return {
    nextLabourNo: nextLabourNo(labour),
    employees: [...fromHere, ...snapshot.docs.filter((doc) => isEmployeeMasterRecord(doc.data())).map((doc) => {
      const data = doc.data();
      return { id: doc.id, employeeNo: text(data.employeeNo) || doc.id, name: text(data.name), designation: text(data.designation), department: text(data.department), location: text(data.location), working: data.status !== 'Inactive', labour: false };
    })].filter((row) => row.name).sort((a, b) => Number(b.working) - Number(a.working) || a.name.localeCompare(b.name)),
  };
}

/** One person's details for editing. Aadhaar is masked unless it was asked for by someone allowed to see it. */
export async function personDetail(context: ComplianceContext, employeeId: string, showAadhaar: boolean) {
  if (showAadhaar) need(context, 'aadhaar');
  const facts = (await peopleFacts(context, [employeeId])).get(employeeId);
  if (!facts) throw new ComplianceError('That person was not found.', 404);
  if (showAadhaar) logAfter(context, 'Viewed Aadhaar', employeeId, facts.name);
  const shown = (value: string | undefined) => (showAadhaar ? value ?? '' : maskAadhaar(value ?? ''));
  const typed: PersonFacts['typed'] = { ...facts.typed, ...(hasPersonValue(facts.typed.aadhaar) ? { aadhaar: shown(facts.typed.aadhaar) } : {}) };
  return {
    person: {
      ...facts,
      greythr: { ...facts.greythr, aadhaar: shown(facts.greythr.aadhaar) },
      typed,
      value: { ...facts.value, aadhaar: shown(facts.value.aadhaar) },
    },
  };
}

export async function savePerson(context: ComplianceContext, employeeId: string, body: unknown) {
  need(context, 'edit');
  const input = parse(personPatchSchema, body);
  const facts = (await peopleFacts(context, [employeeId])).get(employeeId);
  if (!facts) throw new ComplianceError('That person was not found.', 404);
  if (input.labour && !facts.labour) throw new ComplianceError('An employee’s name and number come from greytHR.', 400);
  const ref = col('people').doc(employeeId);
  const changed = await db().runTransaction(async (tx) => {
    const before = (await tx.get(ref)).data() as CompliancePerson | undefined;
    let profile = before?.labour;
    if (facts.labour && (input.labour || input.aadhaar)) {
      const asked = input.labour ?? profile!;
      profile = { ...asked, labourNo: await labourNoFor(tx, context, employeeId, asked.labourNo, input.aadhaar) };
    }
    const fields = { ...(before?.fields ?? {}) };
    const names: string[] = [];
    for (const field of PERSON_FIELDS) {
      const value = input[field];
      if (value === undefined || value === (fields[field] ?? '')) continue;
      names.push(PERSON_LABEL[field]);
      // Same as greytHR's, or emptied: nothing to keep here, so a later greytHR change still comes through.
      if (!value || value === facts.greythr[field]) delete fields[field];
      else fields[field] = value;
    }
    if (JSON.stringify(profile) !== JSON.stringify(before?.labour)) names.push('Name, number or designation');
    if (names.length) tx.set(ref, clean({ ...(before ?? stampNew(context)), ...stampEdit(context), fields, labour: profile }));
    return names;
  });
  // The names of the fields only: values here are identity numbers.
  if (changed.length) logAfter(context, 'Edited person details', employeeId, facts.name, { fields: changed });
  return personDetail(context, employeeId, false);
}
