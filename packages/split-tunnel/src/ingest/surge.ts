import type { RuleBuilder } from '../ir.ts';

function cleanSurgeLine(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const c0 = trimmed.charCodeAt(0);
  // Surge DOMAIN-SET supports `#` and `//` comment lines (https://manual.nssurge.com/rules/domain.html);
  // RULE-SET also supports `;` (https://manual.nssurge.com/rules/ruleset.html).
  if (
    c0 === 35 /* '#' */
    || (c0 === 47 /* '/' */ && trimmed.charCodeAt(1) === 47 /* '/' */)
  ) {
    return null;
  }

  const inlineComment = trimmed.lastIndexOf('#');
  if (inlineComment > 0) {
    return trimmed.slice(0, inlineComment).trimEnd();
  }

  return trimmed;
}

function ingestDomainsetLine(builder: RuleBuilder, raw: string): void {
  const line = cleanSurgeLine(raw);
  if (line === null) {
    return;
  }

  if (line.charCodeAt(0) === 46 /* '.' */) {
    builder.addDomainSuffix(line);
  } else {
    builder.addDomain(line);
  }
}

function ingestRulesetLine(builder: RuleBuilder, raw: string): void {
  const line = cleanSurgeLine(raw);
  if (line === null) {
    return;
  }

  const splitted = line.split(',');
  const type = splitted[0].toUpperCase();
  const value = splitted[1];
  const arg = splitted[2];

  switch (type) {
    case 'DOMAIN':
      builder.addDomain(value);
      break;
    case 'DOMAIN-SUFFIX':
      builder.addDomainSuffix(value);
      break;
    case 'DOMAIN-KEYWORD':
      builder.addDomainKeyword(value);
      break;
    case 'DOMAIN-WILDCARD':
      builder.addDomainWildcard(value);
      break;
    case 'USER-AGENT':
      builder.addUserAgent(value);
      break;
    case 'PROCESS-NAME':
      if (value.includes('/') || value.includes('\\')) {
        builder.addProcessPath(value);
      } else {
        builder.addProcessName(value);
      }
      break;
    case 'URL-REGEX':
      // Surge splits rule lines on `,`, a comma in the regex (e.g. `\d{1,3}`) truncates the pattern
      if (splitted.length > 2) {
        throw new TypeError(`URL-REGEX must not contain ",": ${line}`);
      }
      builder.addUrlRegex(value);
      break;
    case 'IP-CIDR':
      builder.addCidr4(value, arg === 'no-resolve');
      break;
    case 'IP-CIDR6':
      builder.addCidr6(value, arg === 'no-resolve');
      break;
    case 'IP-ASN':
      builder.addIpAsn(value, arg === 'no-resolve');
      break;
    case 'GEOIP':
      builder.addGeoip(value, arg === 'no-resolve');
      break;
    case 'SRC-IP':
      builder.addSourceIpCidr(value);
      break;
    case 'SRC-PORT':
      builder.addSourcePort(value);
      break;
    case 'DEST-PORT':
      builder.addDestPort(value);
      break;
    case 'PROTOCOL':
      builder.addProtocol(value);
      break;
    default:
      builder.addOtherRule(line);
      break;
  }
}

export function ingestSurgeDomainset(builder: RuleBuilder, lines: Iterable<string>): void {
  if (Array.isArray(lines)) {
    for (let i = 0, len = lines.length; i < len; i++) {
      ingestDomainsetLine(builder, lines[i]);
    }
    return;
  }
  for (const line of lines) {
    ingestDomainsetLine(builder, line);
  }
}

export function ingestSurgeRuleset(builder: RuleBuilder, lines: Iterable<string>): void {
  if (Array.isArray(lines)) {
    for (let i = 0, len = lines.length; i < len; i++) {
      ingestRulesetLine(builder, lines[i]);
    }
    return;
  }
  for (const line of lines) {
    ingestRulesetLine(builder, line);
  }
}
