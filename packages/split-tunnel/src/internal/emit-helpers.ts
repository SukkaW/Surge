import { createRetrieKeywordFilter as createKeywordFilter } from 'foxts/retrie';
import type { PassthroughRule, RuleIR, RuleKind } from '../types.ts';
import { compareDomain } from './compare.ts';

export type KeywordMatcher = (value: string) => boolean;

export function createTargetKeywordFilter(keywords: readonly string[]): KeywordMatcher | null {
  return keywords.length > 0 ? createKeywordFilter(keywords) : null;
}

export function recordUnsupported(
  counts: Partial<Record<RuleKind, number>>,
  kind: RuleKind,
  count: number
): void {
  if (count > 0) {
    counts[kind] = (counts[kind] ?? 0) + count;
  }
}

export function forEachInterleavedDomain(
  ir: RuleIR,
  keywordFilter: KeywordMatcher | null,
  onDomain: (domain: string) => void,
  onDomainSuffix: (suffix: string) => void
): void {
  let di = 0;
  let si = 0;
  const dLen = ir.domains.length;
  const sLen = ir.domainSuffixes.length;

  while (di < dLen && si < sLen) {
    const d = ir.domains[di];
    const s = ir.domainSuffixes[si];
    if (compareDomain(d, s) <= 0) {
      if (!keywordFilter?.(d)) {
        onDomain(d);
      }
      di++;
    } else {
      if (!keywordFilter?.(s)) {
        onDomainSuffix(s);
      }
      si++;
    }
  }

  while (di < dLen) {
    const d = ir.domains[di++];
    if (!keywordFilter?.(d)) {
      onDomain(d);
    }
  }

  while (si < sLen) {
    const s = ir.domainSuffixes[si++];
    if (!keywordFilter?.(s)) {
      onDomainSuffix(s);
    }
  }
}

export function emitPassthrough(
  passthrough: readonly PassthroughRule[],
  dialect: string,
  out: string[],
  unsupported: Partial<Record<RuleKind, number>>
): void {
  let skipped = 0;
  for (let i = 0, len = passthrough.length; i < len; i++) {
    const entry = passthrough[i];
    if (entry.dialect === dialect) {
      out.push(entry.rule);
    } else {
      skipped++;
    }
  }
  recordUnsupported(unsupported, 'passthrough', skipped);
}

export function recordAllIpUnsupported(
  ir: RuleIR,
  unsupported: Partial<Record<RuleKind, number>>
): void {
  recordUnsupported(unsupported, 'ip-cidr', ir.noResolve.ipv4.length + ir.ip.ipv4.length);
  recordUnsupported(unsupported, 'ip-cidr6', ir.noResolve.ipv6.length + ir.ip.ipv6.length);
  recordUnsupported(unsupported, 'ip-asn', ir.noResolve.asns.length + ir.ip.asns.length);
  recordUnsupported(unsupported, 'geoip', ir.noResolve.geoips.length + ir.ip.geoips.length);
}
