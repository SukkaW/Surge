import { fastStringCompare } from 'foxts/fast-string-compare';

export function compareDomain(a: string, b: string): number {
  return (a.length - b.length) || fastStringCompare(a, b);
}

export const compareCodeUnit = fastStringCompare;

function isUnsignedInteger(value: string): boolean {
  const len = value.length;
  if (len === 0) return false;
  for (let i = 0; i < len; i++) {
    const c = value.charCodeAt(i);
    if (c < 48 || c > 57) return false;
  }
  return true;
}

function trimLeadingZeros(value: string): string {
  let i = 0;
  const last = value.length - 1;
  while (i < last && value.charCodeAt(i) === 48) {
    i++;
  }
  return i === 0 ? value : value.slice(i);
}

export function compareNumericIdentifier(a: string, b: string): number {
  const aNum = isUnsignedInteger(a);
  const bNum = isUnsignedInteger(b);
  if (aNum && bNum) {
    const aTrim = trimLeadingZeros(a);
    const bTrim = trimLeadingZeros(b);
    return (aTrim.length - bTrim.length) || fastStringCompare(aTrim, bTrim) || fastStringCompare(a, b);
  }
  if (aNum !== bNum) {
    return aNum ? -1 : 1;
  }
  return fastStringCompare(a, b);
}
