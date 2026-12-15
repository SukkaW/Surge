import { appendArrayInPlace } from 'foxts/append-array-in-place';
import { fastStringArrayJoin } from 'foxts/fast-string-array-join';
import type { Artifact, RuleIR, RuleKind } from './types.ts';
import { assembleArtifact } from './internal/artifact.ts';
import { createTargetKeywordFilter, recordUnsupported } from './internal/emit-helpers.ts';
import { emitChannel } from './internal/trace.ts';

export interface SingboxHeadlessRule {
  domain: string[],
  domain_suffix: string[],
  domain_keyword?: string[],
  domain_regex?: string[],
  source_ip_cidr?: string[],
  ip_cidr?: string[],
  source_port?: number[],
  source_port_range?: string[],
  port?: number[],
  port_range?: string[],
  process_name?: string[],
  process_path?: string[],
  network?: string[]
}

export interface SingboxSourceFormat {
  version: 2 | number & {},
  rules: SingboxHeadlessRule[]
}

const SINGBOX_MAX_LENGTH = 120;
/** rule values live at indent 6 */
const RULE_VALUE_INDENT = 6;

type SingboxRuleValue = string[] | number[];

/** prettified JSON of `arr` when it fits `budget`, else null -- bails out early */
function inlineIfFits(arr: SingboxRuleValue, budget: number): string | null {
  if (arr.length === 0) {
    return '[]';
  }

  let len = 2; // [ and ]
  if (len > budget) {
    return null;
  }

  const first = JSON.stringify(arr[0]);
  len += first.length;
  if (len > budget) {
    return null;
  }
  const parts: string[] = [first];
  for (let i = 1, l = arr.length; i < l; i++) {
    const item = JSON.stringify(arr[i]);
    len += item.length + 2; // ', ' separator
    if (len > budget) {
      return null;
    }
    parts.push(item);
  }
  return '[' + fastStringArrayJoin(parts, ', ') + ']';
}

export function singboxSourceToLines(rule: SingboxHeadlessRule): string[] {
  const keys = Object.keys(rule) as Array<keyof SingboxHeadlessRule>;
  const lines: string[] = ['{', '  "version": 2,', '  "rules": [', '    {'];

  for (let i = 0, l = keys.length; i < l; i++) {
    const key = keys[i];
    const arr = rule[key];
    if (!Array.isArray(arr)) {
      throw new TypeError('singbox rule source value is not an array');
    }

    const keyPart = JSON.stringify(key) + ': ';
    const isLast = i === l - 1;
    const trailing = isLast ? '' : ',';
    const budget = SINGBOX_MAX_LENGTH - RULE_VALUE_INDENT - (keyPart.length + (isLast ? 0 : 1));

    const inlined = inlineIfFits(arr, budget);
    if (inlined !== null) {
      lines.push('      ' + keyPart + inlined + trailing);
      continue;
    }

    lines.push('      ' + keyPart + '[');
    for (let j = 0, l2 = arr.length; j < l2; j++) {
      lines.push('        ' + JSON.stringify(arr[j]) + (j === l2 - 1 ? '' : ','));
    }
    lines.push('      ]' + trailing);
  }

  lines.push('    }', '  ]', '}');
  return lines;
}

function ruleset(ir: RuleIR): Artifact {
  return emitChannel.traceSync(() => {
    const unsupported: Partial<Record<RuleKind, number>> = {};
    const kwFilter = createTargetKeywordFilter(ir.domainKeywords);

    let domains: string[];
    let domainSuffixes: string[];
    if (kwFilter === null) {
      domains = ir.domains.slice();
      domainSuffixes = ir.domainSuffixes.slice();
    } else {
      domains = [];
      for (let i = 0, len = ir.domains.length; i < len; i++) {
        const d = ir.domains[i];
        if (!kwFilter(d)) {
          domains.push(d);
        }
      }
      domainSuffixes = [];
      for (let i = 0, len = ir.domainSuffixes.length; i < len; i++) {
        const s = ir.domainSuffixes[i];
        if (!kwFilter(s)) {
          domainSuffixes.push(s);
        }
      }
    }

    const rule: SingboxHeadlessRule = {
      domain: domains,
      domain_suffix: domainSuffixes
    };

    if (ir.domainKeywords.length > 0) {
      rule.domain_keyword = ir.domainKeywords.slice();
    }

    if (
      ir.noResolve.ipv4.length > 0
      || ir.noResolve.ipv6.length > 0
      || ir.ip.ipv4.length > 0
      || ir.ip.ipv6.length > 0
    ) {
      const ipCidrs: string[] = [];
      appendArrayInPlace(ipCidrs, ir.noResolve.ipv4);
      appendArrayInPlace(ipCidrs, ir.noResolve.ipv6);
      appendArrayInPlace(ipCidrs, ir.ip.ipv4);
      appendArrayInPlace(ipCidrs, ir.ip.ipv6);
      rule.ip_cidr = ipCidrs;
    }

    recordUnsupported(unsupported, 'domain-wildcard', ir.domainWildcards.length);
    recordUnsupported(unsupported, 'user-agent', ir.userAgents.length);
    recordUnsupported(unsupported, 'process-name', ir.processNames.length);
    recordUnsupported(unsupported, 'process-path', ir.processPaths.length);
    recordUnsupported(unsupported, 'url-regex', ir.urlRegexes.length);
    recordUnsupported(unsupported, 'src-ip-cidr', ir.sourceIpCidrs.length);
    recordUnsupported(unsupported, 'src-port', ir.sourcePorts.length);
    recordUnsupported(unsupported, 'dst-port', ir.destinationPorts.length);
    recordUnsupported(unsupported, 'protocol', ir.protocols.length);
    recordUnsupported(unsupported, 'ip-asn', ir.noResolve.asns.length + ir.ip.asns.length);
    recordUnsupported(unsupported, 'geoip', ir.noResolve.geoips.length + ir.ip.geoips.length);
    recordUnsupported(unsupported, 'passthrough', ir.passthrough.length);

    return assembleArtifact(singboxSourceToLines(rule), null, unsupported);
  }, { backend: 'sing-box', format: 'ruleset' });
}

export const singBox = {
  ruleset
} as const;
