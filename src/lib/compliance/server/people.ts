import 'server-only';

/**
 * Who the registers are about. Names and identity details come from the greytHR mirror (`employees`,
 * and `employeeSensitive` for identity numbers); what greytHR does not hold is typed here and kept in
 * `compliancePeople`. A value typed here wins. Nothing is ever written back to the mirror.
 */

import { hasPersonValue, maskAadhaar, personSex } from '../person';
import { personSchema } from '../schemas';
import { PERSON_FIELDS, PERSON_LABEL, type CompliancePerson, type PersonField } from '../types';
import { isEmployeeMasterRecord, type EmployeeSensitiveDetail, type SyncedEmployee } from '@/lib/greythr';
import { clean, col, ComplianceError, db, logAfter, need, parse, stampEdit, stampNew, type ComplianceContext } from './context';

export interface PersonFacts {
  employeeId: string;
  employeeNo: string;
  name: string;
  designation: string;
  department: string;
  employmentState: string;
  /** greytHR's value of each field, '' when it has none. */
  greythr: Record<PersonField, string>;
  /** Typed here. */
  typed: Partial<Record<PersonField, string>>;
  /** What the registers print. */
  value: Record<PersonField, string>;
}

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
    const employee = employees.get(id);
    if (!employee) continue;
    const own = typed.get(id) as CompliancePerson | undefined;
    const fields = own?.organizationId === context.organizationId ? own.fields ?? {} : {};
    const greythr = greythrValues(employee as Partial<SyncedEmployee>, (sensitive.get(id) ?? {}) as Partial<EmployeeSensitiveDetail>);
    facts.set(id, {
      employeeId: id, employeeNo: text(employee.employeeNo) || id, name: text(employee.name), designation: text(employee.designation), department: text(employee.department), employmentState: text(employee.employmentState),
      greythr, typed: fields, value: Object.fromEntries(PERSON_FIELDS.map((field) => [field, hasPersonValue(fields[field]) ? fields[field]! : greythr[field]])) as Record<PersonField, string>,
    });
  }
  return facts;
}

/** The employee picker: everyone in the mirror, people still working first. */
export async function employeeList(context: ComplianceContext) {
  need(context, 'setup');
  const snapshot = await db().collection('employees').select('name', 'employeeNo', 'designation', 'department', 'location', 'employmentState', 'status', 'salaryMonth').get();
  return {
    employees: snapshot.docs.filter((doc) => isEmployeeMasterRecord(doc.data())).map((doc) => {
      const data = doc.data();
      return { id: doc.id, employeeNo: text(data.employeeNo) || doc.id, name: text(data.name), designation: text(data.designation), department: text(data.department), location: text(data.location), working: data.status !== 'Inactive' };
    }).filter((row) => row.name).sort((a, b) => Number(b.working) - Number(a.working) || a.name.localeCompare(b.name)),
  };
}

/** One person's details for editing. Aadhaar is masked unless it was asked for by someone allowed to see it. */
export async function personDetail(context: ComplianceContext, employeeId: string, showAadhaar: boolean) {
  if (showAadhaar) need(context, 'aadhaar');
  const facts = (await peopleFacts(context, [employeeId])).get(employeeId);
  if (!facts) throw new ComplianceError('That person was not found in the employee list.', 404);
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
  const input = parse(personSchema, body);
  const facts = (await peopleFacts(context, [employeeId])).get(employeeId);
  if (!facts) throw new ComplianceError('That person was not found in the employee list.', 404);
  const ref = col('people').doc(employeeId);
  const changed = await db().runTransaction(async (tx) => {
    const before = (await tx.get(ref)).data() as CompliancePerson | undefined;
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
    if (names.length) tx.set(ref, clean({ ...(before ?? stampNew(context)), ...stampEdit(context), fields }));
    return names;
  });
  // The names of the fields only: values here are identity numbers.
  if (changed.length) logAfter(context, 'Edited person details', employeeId, facts.name, { fields: changed });
  return personDetail(context, employeeId, false);
}
