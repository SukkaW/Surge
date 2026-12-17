import { domainToASCII } from 'node:url';

const SAFE_ASCII_CHAR = new Uint8Array(128);
for (let c = 97; c <= 122; c++) SAFE_ASCII_CHAR[c] = 1; // a-z
for (let c = 48; c <= 57; c++) SAFE_ASCII_CHAR[c] = 1; // 0-9
SAFE_ASCII_CHAR[95] = 1; // _
SAFE_ASCII_CHAR[45] = 2; // -
SAFE_ASCII_CHAR[46] = 3; // .

/**
 * Fast path for `node:url`'s `domainToASCII`: Node's binding parses a dummy
 * `"ws://x"` URL via Ada and allocates a new V8 string on every call. A non-empty
 * string using only `[a-z0-9._-]` whose last label starts with `[a-z]` (ruling
 * out trailing dots and WHATWG "ends in a number" / IPv4 forms like `foo.123` or
 * `foo.0x1`) and containing no `xn--` punycode label is guaranteed unchanged.
 */
export function fastDomainToASCII(domain: string): string {
  const len = domain.length;
  if (len === 0) return '';

  let lastLabelStart = 0;
  let hasDash = false;

  for (let i = 0; i < len; i++) {
    const c = domain.charCodeAt(i);
    if (c >= 128) return domainToASCII(domain);
    const kind = SAFE_ASCII_CHAR[c];
    if (kind === 0) return domainToASCII(domain);
    if (kind === 3) {
      lastLabelStart = i + 1;
    } else if (kind === 2) {
      hasDash = true;
    }
  }

  // Every char >= 97 accepted by SAFE_ASCII_CHAR is strictly in [a-z] (97..122);
  // NaN (trailing dot) and digits/symbols all fail `>= 97`.
  if (domain.charCodeAt(lastLabelStart) >= 97 && (!hasDash || !domain.includes('xn--'))) {
    return domain;
  }

  return domainToASCII(domain);
}
