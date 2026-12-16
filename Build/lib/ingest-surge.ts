import type { RuleSink, RuleSource } from 'split-tunnel';

function stripInlineHashComment(trimmed: string): string {
  for (let i = 1, len = trimmed.length; i < len; i++) {
    if (trimmed.charCodeAt(i) === 35 /* '#' */) {
      const prev = trimmed.charCodeAt(i - 1);
      if (prev === 32 /* ' ' */ || prev === 9 /* '\t' */) {
        return trimmed.slice(0, i).trimEnd();
      }
    }
  }
  return trimmed;
}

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
    || c0 === 59 /* ';' */
    || (c0 === 47 /* '/' */ && trimmed.charCodeAt(1) === 47 /* '/' */)
  ) {
    return null;
  }

  return stripInlineHashComment(trimmed);
}

function ingestDomainsetLine(sink: RuleSink, raw: string): void {
  const line = cleanSurgeLine(raw);
  if (line === null) {
    return;
  }

  if (line.charCodeAt(0) === 46 /* '.' */) {
    sink.addDomainSuffix(line.slice(1));
  } else {
    sink.addDomain(line);
  }
}

function ingestRulesetLine(sink: RuleSink, raw: string): void {
  const line = cleanSurgeLine(raw);
  if (line === null) {
    return;
  }

  const splitted = line.split(',');
  if (splitted.length < 2) {
    sink.addPassthrough('surge', line);
    return;
  }

  const type = splitted[0].trim().toUpperCase();
  const value = splitted[1].trim();
  const arg = splitted[2]?.trim();

  switch (type) {
    case 'DOMAIN':
      sink.addDomain(value);
      break;
    case 'DOMAIN-SUFFIX':
      sink.addDomainSuffix(value);
      break;
    case 'DOMAIN-KEYWORD':
      if (value.length === 0) {
        throw new TypeError(`DOMAIN-KEYWORD must not be empty: ${line}`);
      }
      sink.addDomainKeyword(value);
      break;
    case 'DOMAIN-WILDCARD':
      sink.addDomainWildcard(value);
      break;
    case 'USER-AGENT':
      sink.addUserAgent(value);
      break;
    case 'PROCESS-NAME':
      if (value.includes('/') || value.includes('\\')) {
        sink.addProcessPath(value);
      } else {
        sink.addProcessName(value);
      }
      break;
    case 'URL-REGEX':
      // Surge splits rule lines on `,`, a comma in the regex (e.g. `\d{1,3}`) truncates the pattern
      if (splitted.length > 2) {
        throw new TypeError(`URL-REGEX must not contain ",": ${line}`);
      }
      sink.addUrlRegex(value);
      break;
    case 'IP-CIDR':
      (arg === 'no-resolve' ? sink.noResolve : sink).addCidr4(value);
      break;
    case 'IP-CIDR6':
      (arg === 'no-resolve' ? sink.noResolve : sink).addCidr6(value);
      break;
    case 'IP-ASN':
      (arg === 'no-resolve' ? sink.noResolve : sink).addIpAsn(value);
      break;
    case 'GEOIP':
      (arg === 'no-resolve' ? sink.noResolve : sink).addGeoip(value);
      break;
    case 'SRC-IP':
      sink.addSourceIpCidr(value);
      break;
    case 'SRC-PORT':
      sink.addSourcePort(value);
      break;
    case 'DEST-PORT':
      sink.addDestPort(value);
      break;
    case 'PROTOCOL':
      sink.addProtocol(value);
      break;
    default:
      sink.addPassthrough('surge', line);
      break;
  }
}

export function surgeDomainset(lines: Iterable<string>): RuleSource {
  return (sink: RuleSink) => {
    if (Array.isArray(lines)) {
      for (let i = 0, len = lines.length; i < len; i++) {
        ingestDomainsetLine(sink, lines[i]);
      }
      return;
    }
    for (const line of lines) {
      ingestDomainsetLine(sink, line);
    }
  };
}

export function surgeRuleset(lines: Iterable<string>): RuleSource {
  return (sink: RuleSink) => {
    if (Array.isArray(lines)) {
      for (let i = 0, len = lines.length; i < len; i++) {
        ingestRulesetLine(sink, lines[i]);
      }
      return;
    }
    for (const line of lines) {
      ingestRulesetLine(sink, line);
    }
  };
}
