import test from 'node:test';
import assert from 'node:assert/strict';

import { HR_AUDIT_MODULE, HR_ENTITY_COLLECTIONS, hrActivityAuditFields, hrAuditActionType, hrCandidateAuditUserId, hrRecordRef } from '../src/lib/hr-audit.ts';
import { classifyAction } from '../src/lib/audit/audit-actions.ts';
import { DEFAULT_SENSITIVE_FIELDS, isSensitiveField } from '../src/lib/audit/audit-redact.ts';
import { buildAuditModules } from '../src/lib/audit/audit-registry.ts';

test('HR events go under the module the audit screens list, with its route', () => {
  assert.equal(HR_AUDIT_MODULE, 'HR & Recruitment');
  const hr = buildAuditModules([]).find(entry => entry.name === HR_AUDIT_MODULE);
  assert.equal(hr.route, '/hr');
  assert.equal(hr.registered, true);
  for (const name of ['Office Hub', 'Mail Hub']) assert.ok(buildAuditModules([]).find(entry => entry.name === name).route, name + ' has its route');
});

test('HR action names the wording rules misread get their own type; the rest are classified as usual', () => {
  const typeOf = action => hrAuditActionType(action) ?? classifyAction(action);
  assert.equal(typeOf('Interview scheduled'), 'CREATE', 'not an automated system event');
  assert.equal(typeOf('Offer sent'), 'UPDATE');
  assert.equal(typeOf('Document request removed'), 'DELETE');
  assert.equal(typeOf('Document request changed'), 'UPDATE');
  assert.equal(typeOf('Requirement created'), 'CREATE');
  assert.equal(typeOf('Compensation approved'), 'APPROVE');
  assert.equal(typeOf('Offer rejected'), 'REJECT');
  assert.equal(typeOf('Submitted for approval'), 'SUBMIT');
  assert.equal(typeOf('Deleted'), 'DELETE');
  assert.equal(typeOf('Restored'), 'RESTORE');
});

test('one activity becomes an audit event pointing at its record', () => {
  const event = hrActivityAuditFields({
    entityType: 'requirement',
    entityId: 'req1',
    requirementId: 'req1',
    action: 'Requirement updated',
    summary: 'HR-REQ-2026-00007 updated',
    oldValue: { positions: 2, priority: 'Normal', proposedCtc: 400000 },
    newValue: { positions: 3, priority: 'Normal', proposedCtc: 450000 },
    remarks: 'Site extended',
  });
  assert.equal(event.module, 'HR & Recruitment');
  assert.equal(event.recordId, 'req1');
  assert.equal(event.recordRef, 'HR-REQ-2026-00007');
  assert.equal(event.collectionName, 'hrRequirements');
  assert.equal(event.documentPath, 'hrRequirements/req1');
  assert.deepEqual(Object.keys(event.details.changes).sort(), ['positions', 'proposedCtc'], 'only what changed');
  assert.deepEqual(event.details.changes.positions, { from: 2, to: 3 });
  assert.equal(event.details.remarks, 'Site extended');
  assert.equal(event.status, 'success');
  assert.equal(event.errorMessage, null);
});

test('a failed send is recorded as a failed operation, with why', () => {
  const event = hrActivityAuditFields({ entityType: 'offer', entityId: 'o1', action: 'Offer email failed', summary: 'Offer email to a@b.c failed: mailbox full' });
  assert.equal(event.status, 'failed');
  assert.equal(event.errorMessage, 'Offer email to a@b.c failed: mailbox full');
});

test('the reference: given, else a number in the values, else the first HR number in the summary', () => {
  assert.equal(hrRecordRef({ recordRef: 'SEL/2026-27/HR/APT/1', summary: 'x' }), 'SEL/2026-27/HR/APT/1');
  assert.equal(hrRecordRef({ summary: 'x', newValue: { offerNumber: 'HR-OFR-2026-00003' } }), 'HR-OFR-2026-00003');
  assert.equal(hrRecordRef({ summary: 'Stage changed for HR-INT-2026-00012 to Final' }), 'HR-INT-2026-00012');
  assert.equal(hrRecordRef({ summary: 'Settings updated' }), null);
});

test('every HR record kind points at a collection; candidates are named apart from users', () => {
  for (const [kind, collection] of Object.entries(HR_ENTITY_COLLECTIONS)) assert.ok(collection, kind);
  assert.equal(hrCandidateAuditUserId('c1'), 'candidate:c1');
  assert.equal(hrCandidateAuditUserId('candidate:c1'), 'candidate:c1');
});

test('HR pay fields are masked on the audit screens for viewers without View Sensitive', () => {
  for (const field of ['offeredCtc', 'proposedCtc', 'expectedCtc', 'currentCtc', 'approvedCtc', 'joiningBonus']) {
    assert.ok(isSensitiveField(field, DEFAULT_SENSITIVE_FIELDS), field);
    assert.ok(isSensitiveField('changes.' + field, DEFAULT_SENSITIVE_FIELDS), 'inside changes: ' + field);
  }
  assert.equal(isSensitiveField('positions', DEFAULT_SENSITIVE_FIELDS), false);
});
