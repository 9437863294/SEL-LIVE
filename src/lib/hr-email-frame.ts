/**
 * The frame HR's candidate emails share (offer, document request): full width of the reading pane,
 * the logo and company name on top, a blue band with the headline, the body, a dark footer with the
 * company's signature. Same colours as the interview email (hr-interview-email.ts).
 *
 * Email-client safe: tables and inline styles only. Dependency-free so node tests load it.
 * Everything passed as text is escaped here; `headlineHtml` and `bodyHtml` arrive already escaped.
 */

export interface HrEmailFrameCompany {
  name: string;
  tagline?: string;
  /** `cid:…` for an attached logo, an https address, or null/blank for the company's initials. */
  logoUrl?: string | null;
}

export const escapeEmailText = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** "Siddhartha Engineering Limited" → "SEL"; small words skipped. */
export const emailInitials = (name: string) =>
  name
    .split(/\s+/)
    .filter(word => /^[A-Za-z]/.test(word) && !/^(of|and|the|&)$/i.test(word))
    .slice(0, 3)
    .map(word => word[0].toUpperCase())
    .join('') || 'HR';

/** The green call-to-action button, then the address spelled out for when the button does not open. */
export function hrEmailButton(href: string, label: string): string {
  const link = escapeEmailText(href);
  return (
    `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:22px 0 10px"><tr><td bgcolor="#087b69" style="border-radius:8px;mso-padding-alt:13px 24px">` +
    `<a href="${link}" style="display:inline-block;color:#ffffff;text-decoration:none;font-size:15px;font-weight:bold;padding:13px 24px">${escapeEmailText(label)} &nbsp;&#8599;</a>` +
    `</td></tr></table>` +
    `<p style="margin:0 0 16px;font-size:12px;color:#596781">If the button does not open, copy this address into your browser:<br><a href="${link}" style="color:#17695e;word-break:break-all">${link}</a></p>`
  );
}

/** A small rounded label above the message, e.g. "OFFER OF EMPLOYMENT". */
export const hrEmailBadge = (label: string) =>
  `<span style="color:#087d70;background:#e1f5ef;padding:5px 10px;border-radius:20px;font-size:11px;font-weight:bold">${escapeEmailText(label)}</span><div style="height:16px;line-height:16px">&nbsp;</div>`;

export function renderHrEmailFrame(input: {
  /** The document title (the subject). */
  title: string;
  company: HrEmailFrameCompany;
  /** Small capitals line in the blue band; blank hides it. */
  eyebrow?: string;
  headlineHtml: string;
  /** The line under the headline, e.g. "Offer of employment · SEL". */
  subLine: string;
  bodyHtml: string;
  /** The footer: the first line large (the company), the rest small. Empty shows the company name. */
  footerLines?: readonly string[];
}): string {
  const companyName = (input.company.name || '').trim();
  const logo = input.company.logoUrl
    ? `<img src="${escapeEmailText(input.company.logoUrl)}" height="44" alt="${escapeEmailText(companyName)}" style="display:block;height:44px;width:auto;border:0">`
    : `<span style="display:inline-block;border:2px solid #c52c40;color:#c52c40;font-weight:bold;font-size:25px;padding:0 7px;border-radius:6px">${escapeEmailText(emailInitials(companyName))}</span>`;
  const footer = (input.footerLines ?? []).map(line => line.trim()).filter(Boolean);
  const eyebrow = (input.eyebrow || '').trim();

  return [
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeEmailText(input.title)}</title></head>`,
    `<body style="margin:0;background:#fff;font-family:Arial,Helvetica,sans-serif;color:#23334d;line-height:1.6">`,
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;background:#fff"><tr><td style="padding:0"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;background:#fff">`,
    `<tr><td style="padding:23px 28px"><table role="presentation" cellspacing="0" cellpadding="0"><tr><td style="vertical-align:middle">${logo}</td><td style="padding-left:13px;vertical-align:middle"><strong style="font-size:16px">${escapeEmailText(companyName)}</strong>${
      input.company.tagline ? `<br><span style="font-size:11px;color:#52647a">${escapeEmailText(input.company.tagline)}</span>` : ''
    }</td></tr></table></td></tr>`,
    `<tr><td bgcolor="#153b60" style="padding:28px;color:#fff">${
      eyebrow ? `<span style="font-size:11px;letter-spacing:2px;color:#9de5da;font-weight:bold">${escapeEmailText(eyebrow)}</span>` : ''
    }<h1 style="font-size:30px;line-height:1.2;margin:10px 0;color:#fff">${input.headlineHtml}</h1><p style="margin:0;color:#d5e6f1;font-size:14px">${escapeEmailText(input.subLine)}</p></td></tr>`,
    `<tr><td style="padding:26px 28px">${input.bodyHtml}</td></tr>`,
    `<tr><td bgcolor="#153b60" style="padding:22px 28px;color:#d7e8f0">${
      footer.length
        ? `<strong style="font-size:16px;color:#fff">${escapeEmailText(footer[0])}</strong>${footer
            .slice(1)
            .map(line => `<br><span style="font-size:12px">${escapeEmailText(line)}</span>`)
            .join('')}`
        : `<strong style="font-size:16px;color:#fff">${escapeEmailText(companyName)}</strong>`
    }</td></tr>`,
    `</table></td></tr></table></body></html>`,
  ].join('');
}
