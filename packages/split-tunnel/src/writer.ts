import { domainToASCII } from 'node:url';
import { merge as mergeCidr } from 'fast-cidr-tools';
import { castArray } from 'foxts/cast-array';
import { Counter } from 'foxts/counter';
import { createRetrieKeywordFilter as createKeywordFilter } from 'foxts/retrie';
import type { RuleIR } from './ir.ts';

export interface RuleOutputMetadata {
  title: string,
  description?: readonly string[],
  date?: Date,
  license?: string,
  homepage?: string,
  expires?: string
}

export type RuleKind =
  | 'domain'
  | 'domain-suffix'
  | 'domain-keyword'
  | 'domain-wildcard'
  | 'user-agent'
  | 'process-name'
  | 'process-path'
  | 'url-regex'
  | 'ip-cidr'
  | 'ip-cidr6'
  | 'geoip'
  | 'ip-asn'
  | 'src-ip-cidr'
  | 'src-port'
  | 'dst-port'
  | 'protocol'
  | 'other';

/**
 * Pure in-memory rule formatter. Every `write*` method is unsupported by default
 * and delegates to {@link onUnsupported}; concrete formats override only the rule
 * kinds they support.
 */
export abstract class RuleWriter {
  public abstract readonly name: string;

  private readonly unsupportedCounts = new Counter<RuleKind>();
  private unsupportedTotal = 0;

  private onUnsupported(kind: RuleKind, count: number): void {
    if (count <= 0) return;
    this.unsupportedTotal += count;
    this.unsupportedCounts.incr(kind, count);
  }

  public get unsupportedCount(): number {
    return this.unsupportedTotal;
  }

  public getUnsupportedCounts(): Readonly<Partial<Record<RuleKind, number>>> {
    return Object.fromEntries(this.unsupportedCounts);
  }

  writeDomain(_domain: string): void {
    this.onUnsupported('domain', 1);
  }

  writeDomainSuffix(_domain: string): void {
    this.onUnsupported('domain-suffix', 1);
  }

  writeDomainKeywords(keywords: Set<string>): void {
    this.onUnsupported('domain-keyword', keywords.size);
  }

  writeDomainWildcard(_wildcard: string): void {
    this.onUnsupported('domain-wildcard', 1);
  }

  writeUserAgents(userAgents: Set<string>): void {
    this.onUnsupported('user-agent', userAgents.size);
  }

  writeProcessNames(processNames: Set<string>): void {
    this.onUnsupported('process-name', processNames.size);
  }

  writeProcessPaths(processPaths: Set<string>): void {
    this.onUnsupported('process-path', processPaths.size);
  }

  writeUrlRegexes(urlRegexes: Set<string>): void {
    this.onUnsupported('url-regex', urlRegexes.size);
  }

  writeIpCidrs(ipCidrs: string[], _noResolve: boolean): void {
    this.onUnsupported('ip-cidr', ipCidrs.length);
  }

  writeIpCidr6s(ipCidr6s: string[], _noResolve: boolean): void {
    this.onUnsupported('ip-cidr6', ipCidr6s.length);
  }

  writeGeoip(geoips: Set<string>, _noResolve: boolean): void {
    this.onUnsupported('geoip', geoips.size);
  }

  writeIpAsns(asns: Set<string>, _noResolve: boolean): void {
    this.onUnsupported('ip-asn', asns.size);
  }

  writeSourceIpCidrs(sourceIpCidrs: string[]): void {
    this.onUnsupported('src-ip-cidr', sourceIpCidrs.length);
  }

  writeSourcePorts(ports: Set<string>): void {
    this.onUnsupported('src-port', ports.size);
  }

  writeDestinationPorts(ports: Set<string>): void {
    this.onUnsupported('dst-port', ports.size);
  }

  writeProtocols(protocols: Set<string>): void {
    this.onUnsupported('protocol', protocols.size);
  }

  writeOtherRules(rules: string[]): void {
    this.onUnsupported('other', rules.length);
  }

  public abstract toLines(): string[] | null;

  // eslint-disable-next-line @typescript-eslint/class-methods-use-this -- overridable base method
  public formatBanner(
    _metadata: RuleOutputMetadata,
    _content: string[],
    _getContentHash?: () => string
  ): string[] | null {
    return null;
  }
}

/**
 * Fan a {@link RuleIR} snapshot out to one or more {@link RuleWriter}s.
 * Performs IDNA punycoding, deterministic domain sorting, keyword filtering,
 * and IPv4 CIDR merging once across all target writers.
 */
export function writeRuleIR(data: RuleIR, writers: RuleWriter | readonly RuleWriter[]): void {
  const targetWriters: readonly RuleWriter[] = castArray(writers as RuleWriter | RuleWriter[]);
  const writersLen = targetWriters.length;
  if (writersLen === 0) {
    return;
  }

  // Both DOMAIN-KEYWORD and whitelisted keywords filter out redundant DOMAIN / DOMAIN-SUFFIX entries
  const kwfilter = createKeywordFilter(data.domainKeywords.concat(data.whitelistKeywords));

  const domainEntries: Array<[domain: string, subdomain: boolean]> = [];
  for (let j = 0, len = data.domains.length; j < len; j++) {
    const line = data.domains[j];
    const includeSubdomain = line.charCodeAt(0) === 46; /* '.' */
    const d = domainToASCII(includeSubdomain ? line.slice(1) : line);
    if (d) domainEntries.push([d, includeSubdomain]);
  }
  domainEntries.sort((a, b) => (a[0].length - b[0].length) || (a[0] < b[0] ? -1 : (a[0] > b[0] ? 1 : 0)));

  for (let j = 0, entriesLen = domainEntries.length; j < entriesLen; j++) {
    const [domain, includeAllSubdomain] = domainEntries[j];
    if (kwfilter(domain)) {
      continue;
    }

    for (let i = 0; i < writersLen; i++) {
      const writer = targetWriters[i];
      if (includeAllSubdomain) {
        writer.writeDomainSuffix(domain);
      } else {
        writer.writeDomain(domain);
      }
    }
  }

  const whiteKwfilter = createKeywordFilter(data.whitelistKeywords);
  const filteredKeywords = data.domainKeywords.filter(kw => !whiteKwfilter(kw));
  const domainKeywords = new Set(filteredKeywords);
  const protocols = new Set(data.protocols);

  for (let i = 0; i < writersLen; i++) {
    const writer = targetWriters[i];
    if (domainKeywords.size) {
      writer.writeDomainKeywords(domainKeywords);
    }
    if (protocols.size) {
      writer.writeProtocols(protocols);
    }
  }

  if (data.domainWildcards.length) {
    for (let j = 0, len = data.domainWildcards.length; j < len; j++) {
      const wildcard = data.domainWildcards[j];
      if (kwfilter(wildcard)) {
        continue;
      }

      for (let i = 0; i < writersLen; i++) {
        targetWriters[i].writeDomainWildcard(wildcard);
      }
    }
  }

  const userAgents = new Set(data.userAgents);
  const processNames = new Set(data.processNames);
  const processPaths = new Set(data.processPaths);
  const sourcePorts = new Set(data.sourcePorts);
  const destPorts = new Set(data.destPorts);
  const urlRegexes = new Set(data.urlRegexes);

  for (let i = 0; i < writersLen; i++) {
    const writer = targetWriters[i];

    if (userAgents.size) {
      writer.writeUserAgents(userAgents);
    }
    if (processNames.size) {
      writer.writeProcessNames(processNames);
    }
    if (processPaths.size) {
      writer.writeProcessPaths(processPaths);
    }
    if (data.sourceIpCidrs.length) {
      writer.writeSourceIpCidrs(data.sourceIpCidrs);
    }
    if (sourcePorts.size) {
      writer.writeSourcePorts(sourcePorts);
    }
    if (destPorts.size) {
      writer.writeDestinationPorts(destPorts);
    }
    if (data.otherRules.length) {
      writer.writeOtherRules(data.otherRules);
    }
    if (urlRegexes.size) {
      writer.writeUrlRegexes(urlRegexes);
    }
  }

  const ipCidrs = data.ipCidrs.length ? mergeCidr(data.ipCidrs, true) : null;
  const ipCidrsNoResolve = data.ipCidrsNoResolve.length ? mergeCidr(data.ipCidrsNoResolve, true) : null;
  const ipCidr6s = data.ipCidr6s.length ? data.ipCidr6s : null;
  const ipCidr6sNoResolve = data.ipCidr6sNoResolve.length ? data.ipCidr6sNoResolve : null;

  const ipAsns = new Set(data.ipAsns);
  const ipAsnsNoResolve = new Set(data.ipAsnsNoResolve);
  const geoips = new Set(data.geoips);
  const geoipsNoResolve = new Set(data.geoipsNoResolve);

  for (let i = 0; i < writersLen; i++) {
    const writer = targetWriters[i];

    // no-resolve
    if (ipCidrsNoResolve) {
      writer.writeIpCidrs(ipCidrsNoResolve, true);
    }
    if (ipCidr6sNoResolve) {
      writer.writeIpCidr6s(ipCidr6sNoResolve, true);
    }
    if (ipAsnsNoResolve.size) {
      writer.writeIpAsns(ipAsnsNoResolve, true);
    }
    if (geoipsNoResolve.size) {
      writer.writeGeoip(geoipsNoResolve, true);
    }

    // triggers DNS resolution
    if (ipCidrs) {
      writer.writeIpCidrs(ipCidrs, false);
    }
    if (ipCidr6s) {
      writer.writeIpCidr6s(ipCidr6s, false);
    }
    if (ipAsns.size) {
      writer.writeIpAsns(ipAsns, false);
    }
    if (geoips.size) {
      writer.writeGeoip(geoips, false);
    }
  }
}
