import test from 'node:test';
import assert from 'node:assert/strict';

import {
  cleanMeetingGuests,
  GUEST_NO_LINK_NOTE,
  googleEmailsGuest,
  guestGetsLink,
  guestsForGoogleEvent,
  officeHubEmailsGuest,
  remoteParticipantIdsOf,
  renderGuestEmail,
  safeMapUrl,
  sanitizeParticipantJoinModes,
  viewerJoinMode,
} from '../src/lib/office-hub-guests.ts';

const meeting = (over = {}) => ({
  title: 'Interview: Rakesh Kumar — HR Round',
  guestTitle: null,
  date: '2026-12-21',
  startTime: '11:00',
  endTime: '11:45',
  timeZone: 'Asia/Kolkata',
  mode: 'Hybrid',
  googleMeetUrl: 'https://meet.google.com/abc-defg-hij',
  meetingUrl: 'https://meet.google.com/abc-defg-hij',
  room: 'Board room',
  location: 'Head office',
  address: null,
  organizerName: 'HR Desk',
  ...over,
});

test('cleanMeetingGuests keeps withLink: false and never writes undefined', () => {
  const guests = cleanMeetingGuests([
    { name: ' Rakesh ', email: ' rakesh@example.com ', withLink: false },
    { name: '', email: 'second@example.com', withLink: true },
    { name: 'Dup', email: 'RAKESH@example.com' },
    { name: 'No mail', email: 'nope' },
    null,
    { name: 'Plain', email: 'plain@example.com', withLink: undefined },
  ]);
  assert.deepEqual(guests, [
    { name: 'Rakesh', email: 'rakesh@example.com', withLink: false },
    { name: 'second@example.com', email: 'second@example.com' },
    { name: 'Plain', email: 'plain@example.com' },
  ]);
  for (const guest of guests) {
    assert.ok(!Object.values(guest).includes(undefined), 'no undefined values');
    if (guest.withLink !== false) assert.ok(!('withLink' in guest), 'withLink written only when false');
  }
  assert.deepEqual(cleanMeetingGuests(null), []);
});

test('guestGetsLink: absent or true means yes', () => {
  assert.equal(guestGetsLink({}), true);
  assert.equal(guestGetsLink({ withLink: true }), true);
  assert.equal(guestGetsLink({ withLink: null }), true);
  assert.equal(guestGetsLink({ withLink: false }), false);
});

test('only guests who get the link go on the Google event', () => {
  const guests = [
    { name: 'A', email: 'a@x.com' },
    { name: 'B', email: 'b@x.com', withLink: false },
  ];
  assert.deepEqual(guestsForGoogleEvent(guests).map((guest) => guest.email), ['a@x.com']);
});

test('Office Hub emails a guest whenever Google does not', () => {
  const linked = { withLink: true };
  const venueOnly = { withLink: false };
  const withEvent = { googleEventId: 'evt1', emailInvitations: true };

  // Google emails a linked guest on its event when told to email…
  assert.equal(googleEmailsGuest(withEvent, linked), true);
  assert.equal(officeHubEmailsGuest(withEvent, linked), false);
  // …never a guest told the venue only (kept off the event).
  assert.equal(googleEmailsGuest(withEvent, venueOnly), false);
  assert.equal(officeHubEmailsGuest(withEvent, venueOnly), true);
  // Google told not to email: Office Hub tells the guest itself.
  assert.equal(officeHubEmailsGuest({ googleEventId: 'evt1', emailInvitations: false }, linked), true);
  assert.equal(officeHubEmailsGuest({ googleEventId: 'evt1', emailInvitations: null }, linked), true);
  // No Google event at all.
  assert.equal(officeHubEmailsGuest({ googleEventId: null, emailInvitations: true }, linked), true);
});

test('renderGuestEmail: a guest who gets the link sees it', () => {
  const email = renderGuestEmail(meeting(), { name: 'Rakesh', email: 'r@x.com' }, 'invitation', null);
  assert.match(email.text, /Join online: https:\/\/meet\.google\.com\/abc-defg-hij/);
  assert.match(email.html, /href="https:\/\/meet\.google\.com\/abc-defg-hij"/);
  assert.match(email.text, /Venue: Board room, Head office/);
});

test('renderGuestEmail: a venue-only guest never sees the link', () => {
  const email = renderGuestEmail(meeting(), { name: 'Rakesh', email: 'r@x.com', withLink: false }, 'invitation', null);
  assert.doesNotMatch(email.text, /meet\.google\.com/);
  assert.doesNotMatch(email.html, /meet\.google\.com/);
  assert.doesNotMatch(email.text, /Join online/);
  assert.match(email.text, /Venue: Board room, Head office/);
  assert.ok(!email.text.includes(GUEST_NO_LINK_NOTE), 'a venue is enough on its own');

  const changed = renderGuestEmail(meeting(), { name: 'Rakesh', email: 'r@x.com', withLink: false }, 'changed', 'Panel moved');
  assert.doesNotMatch(changed.html, /meet\.google\.com/);
  assert.match(changed.text, /Reason: Panel moved/);
});

test('renderGuestEmail: no link and no venue says the organiser will send the details', () => {
  const email = renderGuestEmail(meeting({ mode: 'Online' }), { name: 'Rakesh', email: 'r@x.com', withLink: false }, 'invitation', null);
  assert.doesNotMatch(email.text, /meet\.google\.com/);
  assert.doesNotMatch(email.text, /Venue:/);
  assert.ok(email.text.includes(GUEST_NO_LINK_NOTE));
  assert.ok(email.html.includes(GUEST_NO_LINK_NOTE));
  // A cancellation needs no joining details.
  const cancelled = renderGuestEmail(meeting({ mode: 'Online' }), { name: 'Rakesh', email: 'r@x.com', withLink: false }, 'cancelled', null);
  assert.ok(!cancelled.text.includes(GUEST_NO_LINK_NOTE));
});

test('renderGuestEmail uses the guests\u2019 title when there is one', () => {
  const email = renderGuestEmail(
    meeting({ guestTitle: 'Interview for Site Engineer — HR Round' }),
    { name: 'Rakesh', email: 'r@x.com' },
    'invitation',
    null,
  );
  assert.match(email.subject, /^Invitation: Interview for Site Engineer — HR Round — Monday, 21 Dec 2026$/);
  assert.ok(email.text.includes('Interview for Site Engineer — HR Round'));
  assert.ok(!email.text.includes('Rakesh Kumar — HR Round'), 'the panel title is not shown to the guest');
  const fallback = renderGuestEmail(meeting(), { name: 'Rakesh', email: 'r@x.com' }, 'cancelled', null);
  assert.equal(fallback.subject, 'Cancelled: Interview: Rakesh Kumar — HR Round');
});

test('join modes: only valid values, only participants', () => {
  assert.deepEqual(
    sanitizeParticipantJoinModes({ u1: 'remote', u2: 'in-person', u3: 'somewhere', u4: undefined, stranger: 'remote' }, ['u1', 'u2', 'u3', 'u4']),
    { u1: 'remote', u2: 'in-person' },
  );
  assert.deepEqual(sanitizeParticipantJoinModes(null), {});
  assert.deepEqual(remoteParticipantIdsOf({ u2: 'remote', u1: 'in-person', u3: 'remote' }, ['u1', 'u2', 'u3']), ['u2', 'u3']);
});

test('viewerJoinMode: said on hybrid meetings, implied otherwise', () => {
  const hybrid = { mode: 'Hybrid', participantUserIds: ['u1', 'u2'], remoteParticipantIds: ['u2'] };
  assert.equal(viewerJoinMode(hybrid, 'u2'), 'remote');
  assert.equal(viewerJoinMode(hybrid, 'u1'), 'in-person');
  assert.equal(viewerJoinMode(hybrid, 'outsider'), null);
  assert.equal(viewerJoinMode({ ...hybrid, remoteParticipantIds: null }, 'u1'), null, 'nothing assumed when unsaid');
  assert.equal(viewerJoinMode({ mode: 'Online', participantUserIds: [] }, 'u1'), 'remote');
  assert.equal(viewerJoinMode({ mode: 'Offline', participantUserIds: [] }, 'u1'), 'in-person');
});

test('renderGuestEmail: an at-office interview carries the address and the map link', () => {
  const map = 'https://maps.app.goo.gl/SnmtBCmnHbS6m83M7';
  const address = 'Siddhartha Engineering Limited, Plot No 1015, NH-5, Nayapalli, Bhubaneswar, Odisha 751012';
  const email = renderGuestEmail(meeting({ mode: 'Offline', room: null, location: address, mapUrl: map }), { name: 'Rakesh', email: 'r@x.com', withLink: false }, 'invitation', null);
  assert.ok(email.html.includes('Plot No 1015'), 'the address');
  assert.ok(email.html.includes(`href="${map}"`) && email.html.includes('Open in Google Maps'), 'the map link');
  assert.ok(email.text.includes(`Location map: ${map}`));
  // An online meeting has no venue, so no map; a bad link is never linked.
  assert.ok(!renderGuestEmail(meeting({ mode: 'Online', mapUrl: map }), { name: 'R', email: 'r@x.com' }, 'invitation', null).html.includes('Google Maps'));
  assert.ok(!renderGuestEmail(meeting({ mode: 'Offline', mapUrl: 'javascript:alert(1)' }), { name: 'R', email: 'r@x.com' }, 'invitation', null).html.includes('Google Maps'));
});

test('safeMapUrl: only http(s) links are kept', () => {
  assert.equal(safeMapUrl(' https://maps.app.goo.gl/x '), 'https://maps.app.goo.gl/x');
  assert.equal(safeMapUrl('javascript:alert(1)'), null);
  assert.equal(safeMapUrl('maps.app.goo.gl/x'), null);
  assert.equal(safeMapUrl(''), null);
  assert.equal(safeMapUrl(undefined), null);
});
