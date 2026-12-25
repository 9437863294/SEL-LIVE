/** Outside services, by the address called. Only the host and, for Google, the first part of the path are looked at. */

const HOSTS: Array<[RegExp, string]> = [
  [/(?:^|\.)greythr\.com$/, 'greytHR'],
  [/(?:^|\.)sap(?:-ag)?\.(?:com|cloud)$|(?:^|\.)hana\.ondemand\.com$|(?:^|\.)s4hana\.cloud$/, 'SAP'],
  [/^gmail\.googleapis\.com$/, 'Gmail'],
  [/^(?:drive|docs|sheets)\.googleapis\.com$/, 'Google Drive'],
  [/^calendar(?:-json)?\.googleapis\.com$/, 'Google Calendar'],
  [/^meet\.googleapis\.com$/, 'Google Meet'],
  [/^(?:maps|places|routes|roads)\.googleapis\.com$/, 'Google Maps'],
  [/^(?:oauth2|accounts|sts|iamcredentials)\.google(?:apis)?\.com$/, 'Google sign-in'],
  [/^(?:identitytoolkit|securetoken)\.googleapis\.com$/, 'Firebase Authentication'],
  [/^fcm\.googleapis\.com$/, 'Firebase Cloud Messaging'],
  [/^(?:storage|firebasestorage)\.googleapis\.com$/, 'Cloud Storage'],
  [/^firestore\.googleapis\.com$/, 'Firestore'],
  [/(?:^|\.)(?:firebaseio\.com|firebasedatabase\.app)$/, 'Realtime Database'],
  [/^vision\.googleapis\.com$/, 'Google Vision'],
  [/^safebrowsing\.googleapis\.com$/, 'Google Safe Browsing'],
  [/^cloudkms\.googleapis\.com$/, 'Cloud KMS'],
  [/^(?:generativelanguage|aiplatform)\.googleapis\.com$/, 'Google AI'],
  [/^graph\.microsoft\.com$/, 'Microsoft 365'],
  [/^login\.microsoftonline\.com$/, 'Microsoft sign-in'],
  [/(?:^|\.)anthropic\.com$/, 'Anthropic'],
  [/(?:^|\.)indeed\.com$/, 'Indeed'],
  [/^ipapi\.co$/, 'IP location'],
];
const GOOGLE_PATHS: Array<[RegExp, string]> = [
  [/^\/(?:upload\/)?drive\//, 'Google Drive'],
  [/^\/calendar\//, 'Google Calendar'],
  [/^\/recaptcha\//, 'reCAPTCHA'],
];
/** The app itself, and what this module asks: watching those would be watching the watching. */
const IGNORED = /^(?:localhost|127\.|\[?::1|169\.254\.|metadata\.google\.internal\.?$|(?:logging|monitoring|cloudtrace|run|clouderrorreporting)\.googleapis\.com$)/;

export const OTHER_SERVICE = 'Other';

/** Null: not to be counted. */
export function integrationOf(host: string, path = '/', own: string | null = null): string | null {
  const name = host.toLowerCase().replace(/:\d+$/, '');
  if (!name || IGNORED.test(name) || name === own) return null;
  if (name === 'www.googleapis.com' || name === 'www.google.com') return GOOGLE_PATHS.find(([pattern]) => pattern.test(path))?.[1] ?? 'Google APIs';
  return HOSTS.find(([pattern]) => pattern.test(name))?.[1] ?? OTHER_SERVICE;
}
