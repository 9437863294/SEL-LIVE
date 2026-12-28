import type { ReactNode } from 'react';
import { CalendarDays } from 'lucide-react';
import { BulletList, CareersSkyline, Chip, DetailCard, Eyebrow } from '@/components/hr/careers-public';
import type { CareersPublicCompany } from '@/lib/hr-careers';

/**
 * The privacy policy (`/privacy`), in the look of the careers pages.
 *
 * Every statement here is a promise the company makes in public, so it describes what the code does
 * and nothing more. When a feature starts collecting something, keeps it for longer or sends it to
 * another service, change this text and `UPDATED_ON` in the same piece of work. Where each comes from:
 *
 * - Google Calendar and Meet: src/lib/office-hub-google.ts (`GOOGLE_MEET_SCOPES`) and docs/office-hub.md §14
 * - Gmail: src/lib/mail-hub/oauth-shared.ts (`GMAIL_SCOPES`) and docs/mail-hub.md §7 (retention)
 * - Location: src/lib/user-location-service.ts and docs/BACKGROUND-TRACKING-PLAN.md
 * - Company computers: docs/windows-agent.md; how long: src/lib/windows-agent-policy.ts
 * - The reporting copy, which never deletes: src/lib/reporting-copy.ts
 * - City from the IP address (ipapi.co): src/app/api/session/geo/route.ts
 * - AI: src/lib/hr-ai-server.ts, src/lib/hr-recruitment-automation.ts, src/lib/fleet/server/uploads.ts, src/lib/bill-scan-server.ts, src/lib/app-guide, src/lib/mail-hub/ai-service.ts
 */

const UPDATED_ON = '28 December 2026';

function Text({ children }: { children: ReactNode }) {
  return <p className="text-[14px] leading-relaxed text-[#2f4a5a]">{children}</p>;
}

function OutsideLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="font-semibold text-[#16777b] hover:underline">
      {children}
    </a>
  );
}

export function PrivacyPolicyView({ company }: { company: CareersPublicCompany }) {
  return (
    <>
      <section className="relative isolate mt-4 overflow-hidden rounded-3xl bg-[#e3eeef] sm:mt-7 md:min-h-[260px]">
        <CareersSkyline />
        <div className="max-w-[720px] px-6 pb-[110px] pt-6 sm:px-9 sm:pt-9 md:pb-9">
          <Eyebrow>SEL Live</Eyebrow>
          <h1 className="my-3 text-[28px] font-bold leading-[1.12] tracking-[-1px] sm:text-[38px]">Privacy policy</h1>
          <p className="max-w-[520px] text-[#496373]">
            What information SEL Live collects, why we need it, who we share it with, and the choices you have.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Chip icon={<CalendarDays className="h-3.5 w-3.5" />}>
              Last updated <b>{UPDATED_ON}</b>
            </Chip>
          </div>
        </div>
      </section>

      {/* Narrower than the banner: this is a page of sentences, and full-width lines are hard to read. */}
      <article className="mx-auto mt-4 grid w-full max-w-[960px] grid-cols-1 gap-4">
        <DetailCard title="Who we are">
          <div className="space-y-3">
            <Text>
              SEL Live is the business application of {company.name} (“we”, “us”). Our employees, drivers and other people we
              authorise use it to run our projects, meetings, purchases, payments, vehicles and HR work.
            </Text>
            <Text>
              This policy covers the website seltech.store, the SEL Live Android app, the SEL Live program on company
              computers, and our careers and candidate pages.
            </Text>
          </div>
        </DetailCard>

        <DetailCard title="Information from your Google account">
          <div className="space-y-3">
            <Text>
              Connecting a Google account is optional. Google asks for your permission first, and we receive only what you
              allow. We use it for these purposes and no others:
            </Text>
            <BulletList
              items={[
                'Signing in with Google, if you choose it: your name, email address and profile photo, to sign you in.',
                'Your email address, and for a Gmail mailbox your name: to show which Google account is connected.',
                'Google Calendar events: to create, change and remove the calendar events of meetings arranged in SEL Live, with their participants and a Google Meet link. SEL Live opens only the events it created. If you share your account with the office, meetings arranged by other people are created on your calendar too.',
                'Google Meet settings: to set who may join those meetings.',
                'Gmail, only if you connect a Gmail mailbox: to show your mail inside SEL Live, send the messages you write, and label, file or bin messages when you choose to.',
              ]}
            />
            <Text>
              <b>How it is kept.</b> The key that lets SEL Live reach your Google account is encrypted before it is stored, and
              is never sent to a browser. For a Gmail mailbox we keep message headings and short previews while the mailbox is
              connected. The text of a message you receive is stored only after it is opened, normally for 14 days. Attachments
              you receive are not stored; they are fetched from Google when you open them. Messages you write in SEL Live are
              stored when you save, schedule or send them.
            </Text>
            <Text>
              <b>Who sees it.</b> A personal mailbox can be read in SEL Live only by the person who connected it. A shared
              mailbox can be read by the members added to it. We share information from your Google account only with the people
              you write to or invite, and with the Google services named on this page. When you open a link in a message, SEL
              Live may check its address with Google Safe Browsing.
            </Text>
            <Text>
              <b>What we do not do.</b> We do not sell information from your Google account, use it for advertising, or use it to
              train AI models. If you turn on AI suggestions for your mail, the conversation you ask about is sent to
              Google’s Gemini service to write that summary or draft. This is off until you turn it on.
            </Text>
            <Text>
              <b>How to stop.</b> Press Disconnect in Office Hub settings or in Mail settings, or remove SEL Live at{' '}
              <OutsideLink href="https://myaccount.google.com/permissions">your Google account permissions</OutsideLink>. When
              you press Disconnect we delete the stored key and, for a mailbox, the received mail held in SEL Live. We keep
              meeting records, messages you wrote in SEL Live, the links made between an email and a work record (with its
              subject, sender and date), follow-ups, and the log of actions taken. If you remove access only at Google, also
              press Disconnect, so that the mail held in SEL Live is deleted.
            </Text>
            <Text>
              <b>Reporting copy.</b> We keep a separate copy of the SEL Live database for reporting, which can include the
              information above. Only people given a login to that database can open it. Information deleted from SEL Live can
              stay in that copy until it is removed there. To have yours removed, contact us.
            </Text>
            <Text>
              SEL Live’s use and transfer to any other app of information received from Google APIs will adhere to the{' '}
              <OutsideLink href="https://developers.google.com/terms/api-services-user-data-policy">
                Google API Services User Data Policy
              </OutsideLink>
              , including the Limited Use requirements.
            </Text>
          </div>
        </DetailCard>

        <DetailCard title="Other information we collect">
          <div className="space-y-3">
            <Text>What we hold about you depends on how you use SEL Live:</Text>
            <BulletList
              items={[
                'Your account: name, email address, phone number, photo, employee code, designation, department and the access you have been given.',
                'Employment: attendance, leave, salary, bank and identity details, and the documents needed to employ and pay you.',
                'Job applications: the details, resume, answers and documents you send us, and our notes on interviews and offers.',
                'Work records: the requests, bills, expenses, trips, meetings, tasks, approvals, messages, photos, voice messages and files you add.',
                'Other mailboxes: if you connect Outlook or a company mailbox, it is handled in the same way as a Gmail mailbox above.',
                'Work calls: the number you dial from the work directory and what you then confirm about the call. We do not read your phone’s call log or listen to calls.',
                'Business contacts: names and contact details of people at our clients, vendors and contractors.',
                'Technical details: sign-ins, IP address, browser and device details, the actions taken in SEL Live, and the address used to send notifications to your device.',
              ]}
            />
            <Text>
              SEL Live uses browser storage and cookies to keep you signed in and remember your settings. It has no advertising
              cookies. The sign-in page uses Google reCAPTCHA to keep out automated sign-ins; it may set its own cookie and read
              details of your browser and device.
            </Text>
          </div>
        </DetailCard>

        <DetailCard title="Location">
          <div className="space-y-3">
            <Text>SEL Live records your location:</Text>
            <BulletList
              items={[
                'During a trip you start, to record the route and distance until you stop it.',
                'While an administrator has turned on location tracking for your account. It is off unless they turn it on. We keep the latest position and the history.',
                'Once, when you add certain entries, such as fuel, site progress or a survey point.',
              ]}
            />
            <Text>
              When you sign in or open SEL Live, it also estimates your city from your IP address, which is not an exact position.
            </Text>
            <Text>
              On Android, recording can continue while the app is closed or not in use. Android shows a notification the whole
              time it is running. Your device asks for permission first, and you can withdraw it in the device’s settings.
            </Text>
          </div>
        </DetailCard>

        <DetailCard title="Company computers">
          <div className="space-y-3">
            <Text>
              The SEL Live program on company computers records sign-in and sign-out times, when the computer is active, idle or
              locked, and which programs are in use. Window titles, website names and document names are recorded only if the
              company turns that on. In SEL Live, detailed activity is normally kept for 90 days; daily totals and attendance
              are kept longer.
            </Text>
            <Text>
              It does not record keystrokes, passwords, the clipboard, the contents of messages or documents, the screen, the
              camera or the microphone.
            </Text>
          </div>
        </DetailCard>

        <DetailCard title="How we use information">
          <BulletList
            items={[
              'To run SEL Live and give each person the access their work needs.',
              'To manage projects, purchases, payments, vehicles, attendance, salary and recruitment.',
              'To send notifications, reminders and emails about that work.',
              'To keep SEL Live secure, find faults and look into misuse.',
              'To meet our legal, tax and audit duties.',
            ]}
          />
        </DetailCard>

        <DetailCard title="AI features">
          <div className="space-y-3">
            <Text>
              Some features use AI to read or write text, such as reading a resume, a bill or an odometer photo, drafting a job
              description, or answering a question about work records. The text, document or photo needed for that request is
              sent to Anthropic (Claude) or Google (Gemini and Cloud Vision).
            </Text>
            <Text>
              AI may also score a resume against the job, including when an application arrives. The score is advice to our
              staff. It does not accept, reject or move an application by itself.
            </Text>
          </div>
        </DetailCard>

        <DetailCard title="Who we share information with">
          <div className="space-y-3">
            <Text>We do not sell personal information. We share it only with:</Text>
            <BulletList
              items={[
                'Companies that provide services to SEL Live: Google (hosting, database, file storage, maps, sign-in, security checks, AI features and notifications), Anthropic (AI features), greytHR (HR and payroll), ipapi.co (your city from your IP address), our email provider, Microsoft if you connect an Outlook mailbox, and Meta if we message a job applicant on WhatsApp.',
                'Clients, vendors, banks and advisers, when the work itself requires it.',
                'Authorities, when the law requires it.',
              ]}
            />
            <Text>Some of these companies store information outside India, including in the United States.</Text>
          </div>
        </DetailCard>

        <DetailCard title="How we protect and keep information">
          <div className="space-y-3">
            <Text>
              Information is encrypted while it travels to and from SEL Live. Access depends on each person’s role, and important
              actions are logged. No system is completely secure, so please tell us at once if you think your account has been
              misused.
            </Text>
            <Text>
              We keep information for as long as we need it for the purposes above, or for as long as the law requires. The
              shorter periods for mail and computer activity given above apply to SEL Live itself, not to the reporting copy.
            </Text>
          </div>
        </DetailCard>

        <DetailCard title="Your choices">
          <div className="space-y-3">
            <Text>
              You can ask us to show you the personal information we hold about you, correct it, or delete it. You can also
              withdraw a permission you have given. We may have to keep some records, such as accounts and employment records,
              where the law requires it.
            </Text>
            <Text>SEL Live is meant for people at work and job applicants. It is not meant for children.</Text>
          </div>
        </DetailCard>

        <DetailCard title="Changes and contact">
          <div className="space-y-3">
            <Text>When this policy changes, we update this page and the date at the top.</Text>
            <Text>
              For a question, a request or a complaint about your information, write to {company.name}
              {company.address ? `, ${company.address}` : ''}
              {company.email ? (
                <>
                  , or email{' '}
                  <a href={`mailto:${company.email}`} className="font-semibold text-[#16777b] hover:underline">
                    {company.email}
                  </a>
                </>
              ) : null}
              .
            </Text>
          </div>
        </DetailCard>
      </article>
    </>
  );
}
