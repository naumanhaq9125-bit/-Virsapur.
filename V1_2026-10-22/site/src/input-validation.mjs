const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?$/;
const PERSON_NAME = /^[\p{L}\p{M}]+(?:[ .'’\-][\p{L}\p{M}]+)*\.?$/u;

export function isValidEmailAddress(value) {
  if (typeof value !== 'string') return false;
  const email = value.trim();
  if (!email || email.length > 254 || /[\s<>(),;:"\\]/.test(email)) return false;
  const at = email.lastIndexOf('@');
  if (at < 1 || at !== email.indexOf('@')) return false;
  const local = email.slice(0, at), domain = email.slice(at + 1);
  if (local.length > 64 || domain.length > 253 || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  const labels = domain.split('.');
  return labels.length >= 2 && labels.every(label => label.length > 0 && label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label)) && labels.at(-1).length >= 2;
}

export function isValidDateOnly(value) {
  if (typeof value !== 'string' || !DATE_ONLY.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function isValidDateTime(value) {
  if (typeof value !== 'string') return false;
  if (!DATE_TIME.test(value) || !isValidDateOnly(value.slice(0, 10))) return false;
  return Number.isFinite(Date.parse(value));
}

export function isValidPersonName(value) {
  return typeof value === 'string' && PERSON_NAME.test(value.trim());
}

export function isValidOptionalPhone(value) {
  if (typeof value !== 'string') return false;
  const phone = value.trim();
  if (!phone) return true;
  if (phone.length > 40 || !/^(?:\+|00)?[0-9\s().-]+$/.test(phone)) return false;
  let digits = phone.replace(/\D/g, '');
  if (phone.startsWith('00')) digits = digits.slice(2);
  return digits.length >= 7 && digits.length <= 15;
}
