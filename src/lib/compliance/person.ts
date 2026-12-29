/** Small rules about a person's printed details, shared by the server and the forms. */

export const hasPersonValue = (value: string | null | undefined): value is string => Boolean(value && value.trim());

/** `•••• •••• 1234`. Nothing to hide stays empty. */
export function maskAadhaar(value: string): string {
  const digits = value.replace(/\D/g, '');
  return digits ? `•••• •••• ${digits.slice(-4)}` : '';
}

/** greytHR sends `M`, `Male`…; the registers print MALE or FEMALE. */
export function personSex(value: string): string {
  if (/^f/i.test(value)) return 'FEMALE';
  if (/^m/i.test(value)) return 'MALE';
  return value.toUpperCase();
}
