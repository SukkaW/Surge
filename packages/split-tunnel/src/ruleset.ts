import { merge as mergeCidr } from 'fast-cidr-tools';
import { fastIpVersion } from 'foxts/fast-ip-version';
import { createRetrieKeywordFilter as createKeywordFilter } from 'foxts/retrie';
import { HostnameSmolTrie } from 'hntrie/smol';
import { fastDomainToASCII } from './fast-domain-to-ascii.ts';
import { compareCodeUnit, compareDomain, compareNumericIdentifier } from './internal/compare.ts';
import { buildIRChannel } from './internal/trace.ts';
import type {
  CompileOptions,
  IpRuleSink,
  PassthroughRule,
  RuleIR,
  RuleSink,
  RuleSource,
  SingleOrMany
} from './types.ts';

interface RuleSetState {
  domainTrie: HostnameSmolTrie,
  domainKeywords: Set<string>,
  domainWildcards: Set<string>,
  userAgents: Set<string>,
  processNames: Set<string>,
  processPaths: Set<string>,
  urlRegexes: Set<string>,
  sourceIpCidrs: Set<string>,
  sourcePorts: Set<string>,
  destinationPorts: Set<string>,
  protocols: Set<string>,
  ipIpv4: Set<string>,
  ipIpv6: Set<string>,
  ipAsns: Set<string>,
  ipGeoips: Set<string>,
  noResolveIpv4: Set<string>,
  noResolveIpv6: Set<string>,
  noResolveAsns: Set<string>,
  noResolveGeoips: Set<string>,
  passthrough: PassthroughRule[]
}

function createEmptyState(): RuleSetState {
  return {
    domainTrie: new HostnameSmolTrie(),
    domainKeywords: new Set(),
    domainWildcards: new Set(),
    userAgents: new Set(),
    processNames: new Set(),
    processPaths: new Set(),
    urlRegexes: new Set(),
    sourceIpCidrs: new Set(),
    sourcePorts: new Set(),
    destinationPorts: new Set(),
    protocols: new Set(),
    ipIpv4: new Set(),
    ipIpv6: new Set(),
    ipAsns: new Set(),
    ipGeoips: new Set(),
    noResolveIpv4: new Set(),
    noResolveIpv6: new Set(),
    noResolveAsns: new Set(),
    noResolveGeoips: new Set(),
    passthrough: []
  };
}

function normalizeExactDomain(raw: string): string | null {
  if (raw.length === 0 || raw.charCodeAt(0) === 46 /* '.' */) {
    return null;
  }
  const normalized = fastDomainToASCII(raw);
  // Guard against Unicode full stops (e.g. U+3002) converting to a leading ASCII dot,
  // which HostnameSmolTrie#add would silently promote to a subdomain rule.
  if (normalized.length === 0 || normalized.charCodeAt(0) === 46 /* '.' */) {
    return null;
  }
  return normalized;
}

function normalizeDomainSuffix(raw: string): string | null {
  const stripped = raw.charCodeAt(0) === 46 /* '.' */ ? raw.slice(1) : raw;
  if (stripped.length === 0 || stripped.charCodeAt(0) === 46 /* '.' */) {
    return null;
  }
  const normalized = fastDomainToASCII(stripped);
  if (normalized.length === 0 || normalized.charCodeAt(0) === 46 /* '.' */) {
    return null;
  }
  return normalized;
}

function ipToCidr(ip: string, version: 4 | 6): string {
  if (ip.includes('/')) return ip;
  return version === 4 ? ip + '/32' : ip + '/128';
}

function addExactDomain(trie: HostnameSmolTrie, raw: string | null): void {
  if (raw === null) return;
  const normalized = normalizeExactDomain(raw);
  if (normalized !== null) {
    trie.add(normalized);
  }
}

function addDomainSuffixEntry(trie: HostnameSmolTrie, raw: string | null): void {
  if (raw === null) return;
  const normalized = normalizeDomainSuffix(raw);
  if (normalized !== null) {
    trie.addSubdomain(normalized);
  }
}

function addStrings(target: Set<string>, input: SingleOrMany<string>): void {
  if (typeof input === 'string') {
    target.add(input);
    return;
  }
  if (Array.isArray(input)) {
    for (let i = 0, len = input.length; i < len; i++) {
      target.add(input[i]);
    }
    return;
  }
  for (const item of input) {
    target.add(item);
  }
}

function assertNonEmptyKeyword(keyword: string): string {
  if (keyword.length === 0) {
    throw new TypeError('Domain keyword must not be empty');
  }
  return keyword;
}

function addKeywords(target: Set<string>, input: SingleOrMany<string>): void {
  if (typeof input === 'string') {
    target.add(assertNonEmptyKeyword(input));
    return;
  }
  if (Array.isArray(input)) {
    for (let i = 0, len = input.length; i < len; i++) {
      assertNonEmptyKeyword(input[i]);
    }
    for (let i = 0, len = input.length; i < len; i++) {
      target.add(input[i]);
    }
    return;
  }
  const validated: string[] = [];
  for (const item of input) {
    validated.push(assertNonEmptyKeyword(item));
  }
  for (let i = 0, len = validated.length; i < len; i++) {
    target.add(validated[i]);
  }
}

function addStringOrNumbers(target: Set<string>, input: SingleOrMany<string | number>): void {
  if (typeof input === 'string') {
    target.add(input);
    return;
  }
  if (typeof input === 'number') {
    target.add(String(input));
    return;
  }
  if (Array.isArray(input)) {
    for (let i = 0, len = input.length; i < len; i++) {
      const item = input[i];
      target.add(typeof item === 'number' ? String(item) : item);
    }
    return;
  }
  for (const item of input) {
    target.add(typeof item === 'number' ? String(item) : item);
  }
}

function addProtocols(target: Set<string>, input: SingleOrMany<string>): void {
  if (typeof input === 'string') {
    target.add(input.toUpperCase());
    return;
  }
  if (Array.isArray(input)) {
    for (let i = 0, len = input.length; i < len; i++) {
      target.add(input[i].toUpperCase());
    }
    return;
  }
  for (const item of input) {
    target.add(item.toUpperCase());
  }
}

function addMixedCidrs(ipv4: Set<string>, ipv6: Set<string>, input: SingleOrMany<string>): void {
  if (typeof input === 'string') {
    const version = fastIpVersion(input);
    if (version === 4) {
      ipv4.add(ipToCidr(input, 4));
    } else if (version === 6) {
      ipv6.add(ipToCidr(input, 6));
    }
    return;
  }
  if (Array.isArray(input)) {
    for (let i = 0, len = input.length; i < len; i++) {
      const cidr = input[i];
      const version = fastIpVersion(cidr);
      if (version === 4) {
        ipv4.add(ipToCidr(cidr, 4));
      } else if (version === 6) {
        ipv6.add(ipToCidr(cidr, 6));
      }
    }
    return;
  }
  for (const cidr of input) {
    const version = fastIpVersion(cidr);
    if (version === 4) {
      ipv4.add(ipToCidr(cidr, 4));
    } else if (version === 6) {
      ipv6.add(ipToCidr(cidr, 6));
    }
  }
}

function addFamilyCidrs(target: Set<string>, version: 4 | 6, input: SingleOrMany<string>): void {
  if (typeof input === 'string') {
    target.add(ipToCidr(input, version));
    return;
  }
  if (Array.isArray(input)) {
    for (let i = 0, len = input.length; i < len; i++) {
      target.add(ipToCidr(input[i], version));
    }
    return;
  }
  for (const cidr of input) {
    target.add(ipToCidr(cidr, version));
  }
}

function sortStrings(set: Set<string>): string[] {
  return set.size > 0 ? Array.from(set).sort(compareCodeUnit) : [];
}

function sortNumericIdentifiers(set: Set<string>): string[] {
  return set.size > 0 ? Array.from(set).sort(compareNumericIdentifier) : [];
}

function mergeCidrs(set: Set<string>): string[] {
  return set.size > 0 ? mergeCidr(Array.from(set), true) : [];
}

interface RuleSetInternals {
  state: RuleSetState | null,
  readonly noResolve: IpRuleSink,
  readonly sink: RuleSink
}

const internalsMap = new WeakMap<RuleSet, RuleSetInternals>();
const RULESET_BRAND = Symbol.for('split-tunnel.RuleSet');

function assertState(ruleSet: RuleSet): RuleSetState {
  const internals = internalsMap.get(ruleSet);
  if (!internals?.state) {
    throw new TypeError('RuleSet has already been compiled and consumed');
  }
  return internals.state;
}

/**
 * Mutable, consuming rule collector that compiles accumulated rules into an
 * immutable, canonical {@link RuleIR}.
 */
export class RuleSet implements RuleSink {
  constructor() {
    const noResolve: IpRuleSink = {
      addCidr: (cidrs) => {
        const state = assertState(this);
        addMixedCidrs(state.noResolveIpv4, state.noResolveIpv6, cidrs);
        return noResolve;
      },
      addCidr4: (cidrs) => {
        const state = assertState(this);
        addFamilyCidrs(state.noResolveIpv4, 4, cidrs);
        return noResolve;
      },
      addCidr6: (cidrs) => {
        const state = assertState(this);
        addFamilyCidrs(state.noResolveIpv6, 6, cidrs);
        return noResolve;
      },
      addIpAsn: (asns) => {
        const state = assertState(this);
        addStringOrNumbers(state.noResolveAsns, asns);
        return noResolve;
      },
      addGeoip: (countries) => {
        const state = assertState(this);
        addStrings(state.noResolveGeoips, countries);
        return noResolve;
      }
    };

    const sinkNoResolve: IpRuleSink = {
      addCidr(cidrs) {
        noResolve.addCidr(cidrs);
        return this;
      },
      addCidr4(cidrs) {
        noResolve.addCidr4(cidrs);
        return this;
      },
      addCidr6(cidrs) {
        noResolve.addCidr6(cidrs);
        return this;
      },
      addIpAsn(asns) {
        noResolve.addIpAsn(asns);
        return this;
      },
      addGeoip(countries) {
        noResolve.addGeoip(countries);
        return this;
      }
    };

    const sink: RuleSink = {
      noResolve: sinkNoResolve,
      addDomain: (domains) => {
        this.addDomain(domains);
        return sink;
      },
      addDomainSuffix: (domains) => {
        this.addDomainSuffix(domains);
        return sink;
      },
      addDomainKeyword: (keywords) => {
        this.addDomainKeyword(keywords);
        return sink;
      },
      addDomainWildcard: (wildcards) => {
        this.addDomainWildcard(wildcards);
        return sink;
      },
      addProcessName: (names) => {
        this.addProcessName(names);
        return sink;
      },
      addProcessPath: (paths) => {
        this.addProcessPath(paths);
        return sink;
      },
      addUserAgent: (userAgents) => {
        this.addUserAgent(userAgents);
        return sink;
      },
      addUrlRegex: (regexes) => {
        this.addUrlRegex(regexes);
        return sink;
      },
      addSourceIpCidr: (cidrs) => {
        this.addSourceIpCidr(cidrs);
        return sink;
      },
      addSourcePort: (ports) => {
        this.addSourcePort(ports);
        return sink;
      },
      addDestPort: (ports) => {
        this.addDestPort(ports);
        return sink;
      },
      addProtocol: (protocols) => {
        this.addProtocol(protocols);
        return sink;
      },
      addCidr: (cidrs) => {
        this.addCidr(cidrs);
        return sink;
      },
      addCidr4: (cidrs) => {
        this.addCidr4(cidrs);
        return sink;
      },
      addCidr6: (cidrs) => {
        this.addCidr6(cidrs);
        return sink;
      },
      addIpAsn: (asns) => {
        this.addIpAsn(asns);
        return sink;
      },
      addGeoip: (countries) => {
        this.addGeoip(countries);
        return sink;
      },
      addPassthrough: (dialect, rules) => {
        this.addPassthrough(dialect, rules);
        return sink;
      }
    };

    internalsMap.set(this, {
      state: createEmptyState(),
      noResolve,
      sink
    });
  }

  public static from(this: void, ir: RuleIR): RuleSet {
    const ruleSet = new RuleSet();
    ruleSet
      .addDomain(ir.domains)
      .addDomainSuffix(ir.domainSuffixes)
      .addDomainKeyword(ir.domainKeywords)
      .addDomainWildcard(ir.domainWildcards)
      .addUserAgent(ir.userAgents)
      .addProcessName(ir.processNames)
      .addProcessPath(ir.processPaths)
      .addUrlRegex(ir.urlRegexes)
      .addSourceIpCidr(ir.sourceIpCidrs)
      .addSourcePort(ir.sourcePorts)
      .addDestPort(ir.destinationPorts)
      .addProtocol(ir.protocols)
      .addCidr4(ir.ip.ipv4)
      .addCidr6(ir.ip.ipv6)
      .addIpAsn(ir.ip.asns)
      .addGeoip(ir.ip.geoips);

    ruleSet.noResolve
      .addCidr4(ir.noResolve.ipv4)
      .addCidr6(ir.noResolve.ipv6)
      .addIpAsn(ir.noResolve.asns)
      .addGeoip(ir.noResolve.geoips);

    for (let i = 0, len = ir.passthrough.length; i < len; i++) {
      const entry = ir.passthrough[i];
      ruleSet.addPassthrough(entry.dialect, entry.rule);
    }

    return ruleSet;
  }

  public get noResolve(): IpRuleSink {
    return internalsMap.get(this)!.noResolve;
  }

  public addDomain(domains: SingleOrMany<string | null> | null): this {
    const { domainTrie } = assertState(this);
    if (domains === null) return this;
    if (typeof domains === 'string') {
      addExactDomain(domainTrie, domains);
      return this;
    }
    if (Array.isArray(domains)) {
      for (let i = 0, len = domains.length; i < len; i++) {
        addExactDomain(domainTrie, domains[i]);
      }
      return this;
    }
    for (const d of domains) {
      addExactDomain(domainTrie, d);
    }
    return this;
  }

  public addDomainSuffix(domains: SingleOrMany<string | null> | null): this {
    const { domainTrie } = assertState(this);
    if (domains === null) return this;
    if (typeof domains === 'string') {
      addDomainSuffixEntry(domainTrie, domains);
      return this;
    }
    if (Array.isArray(domains)) {
      for (let i = 0, len = domains.length; i < len; i++) {
        addDomainSuffixEntry(domainTrie, domains[i]);
      }
      return this;
    }
    for (const d of domains) {
      addDomainSuffixEntry(domainTrie, d);
    }
    return this;
  }

  public addDomainKeyword(keywords: SingleOrMany<string>): this {
    addKeywords(assertState(this).domainKeywords, keywords);
    return this;
  }

  public addDomainWildcard(wildcards: SingleOrMany<string>): this {
    addStrings(assertState(this).domainWildcards, wildcards);
    return this;
  }

  public addUserAgent(userAgents: SingleOrMany<string>): this {
    addStrings(assertState(this).userAgents, userAgents);
    return this;
  }

  public addProcessName(names: SingleOrMany<string>): this {
    addStrings(assertState(this).processNames, names);
    return this;
  }

  public addProcessPath(paths: SingleOrMany<string>): this {
    addStrings(assertState(this).processPaths, paths);
    return this;
  }

  public addUrlRegex(regexes: SingleOrMany<string>): this {
    addStrings(assertState(this).urlRegexes, regexes);
    return this;
  }

  public addSourceIpCidr(cidrs: SingleOrMany<string>): this {
    addStrings(assertState(this).sourceIpCidrs, cidrs);
    return this;
  }

  public addSourcePort(ports: SingleOrMany<string | number>): this {
    addStringOrNumbers(assertState(this).sourcePorts, ports);
    return this;
  }

  public addDestPort(ports: SingleOrMany<string | number>): this {
    addStringOrNumbers(assertState(this).destinationPorts, ports);
    return this;
  }

  public addProtocol(protocols: SingleOrMany<string>): this {
    addProtocols(assertState(this).protocols, protocols);
    return this;
  }

  public addCidr(cidrs: SingleOrMany<string>): this {
    const state = assertState(this);
    addMixedCidrs(state.ipIpv4, state.ipIpv6, cidrs);
    return this;
  }

  public addCidr4(cidrs: SingleOrMany<string>): this {
    addFamilyCidrs(assertState(this).ipIpv4, 4, cidrs);
    return this;
  }

  public addCidr6(cidrs: SingleOrMany<string>): this {
    addFamilyCidrs(assertState(this).ipIpv6, 6, cidrs);
    return this;
  }

  public addIpAsn(asns: SingleOrMany<string | number>): this {
    addStringOrNumbers(assertState(this).ipAsns, asns);
    return this;
  }

  public addGeoip(countries: SingleOrMany<string>): this {
    addStrings(assertState(this).ipGeoips, countries);
    return this;
  }

  public addPassthrough(dialect: string, rules: SingleOrMany<string>): this {
    const { passthrough } = assertState(this);
    if (typeof rules === 'string') {
      passthrough.push({ dialect, rule: rules });
      return this;
    }
    if (Array.isArray(rules)) {
      for (let i = 0, len = rules.length; i < len; i++) {
        passthrough.push({ dialect, rule: rules[i] });
      }
      return this;
    }
    for (const rule of rules) {
      passthrough.push({ dialect, rule });
    }
    return this;
  }

  public ingest(source: RuleSource): this {
    assertState(this);
    source(internalsMap.get(this)!.sink);
    return this;
  }

  public clone(): RuleSet {
    const state = assertState(this);
    const copy = new RuleSet();
    internalsMap.get(copy)!.state = {
      domainTrie: state.domainTrie.clone(),
      domainKeywords: new Set(state.domainKeywords),
      domainWildcards: new Set(state.domainWildcards),
      userAgents: new Set(state.userAgents),
      processNames: new Set(state.processNames),
      processPaths: new Set(state.processPaths),
      urlRegexes: new Set(state.urlRegexes),
      sourceIpCidrs: new Set(state.sourceIpCidrs),
      sourcePorts: new Set(state.sourcePorts),
      destinationPorts: new Set(state.destinationPorts),
      protocols: new Set(state.protocols),
      ipIpv4: new Set(state.ipIpv4),
      ipIpv6: new Set(state.ipIpv6),
      ipAsns: new Set(state.ipAsns),
      ipGeoips: new Set(state.ipGeoips),
      noResolveIpv4: new Set(state.noResolveIpv4),
      noResolveIpv6: new Set(state.noResolveIpv6),
      noResolveAsns: new Set(state.noResolveAsns),
      noResolveGeoips: new Set(state.noResolveGeoips),
      passthrough: state.passthrough.map(entry => ({ dialect: entry.dialect, rule: entry.rule }))
    };
    return copy;
  }

  public compile(options?: CompileOptions): RuleIR {
    const state = assertState(this);
    // Consume immediately so a failed finalization cannot leave partially transformed state reusable.
    internalsMap.get(this)!.state = null;

    return buildIRChannel.traceSync(() => finalizeIR(state, options), { ruleSet: this });
  }
}

Object.defineProperty(RuleSet.prototype, RULESET_BRAND, { value: true });

function finalizeIR(state: RuleSetState, options?: CompileOptions): RuleIR {
  const exclude = options?.exclude;
  let excludeKwFilter: ((value: string) => boolean) | null = null;

  if (exclude) {
    if (exclude.domains !== undefined) {
      if (typeof exclude.domains === 'string') {
        const d = normalizeExactDomain(exclude.domains);
        if (d !== null) {
          state.domainTrie.whitelist(d);
        }
      } else {
        for (const raw of exclude.domains) {
          const d = normalizeExactDomain(raw);
          if (d !== null) {
            state.domainTrie.whitelist(d);
          }
        }
      }
    }
    if (exclude.domainSuffixes !== undefined) {
      if (typeof exclude.domainSuffixes === 'string') {
        const d = normalizeDomainSuffix(exclude.domainSuffixes);
        if (d !== null) {
          state.domainTrie.whitelist('.' + d);
        }
      } else {
        for (const raw of exclude.domainSuffixes) {
          const d = normalizeDomainSuffix(raw);
          if (d !== null) {
            state.domainTrie.whitelist('.' + d);
          }
        }
      }
    }
    if (exclude.domainKeywords !== undefined) {
      const excludeKeywords: string[] = [];
      if (typeof exclude.domainKeywords === 'string') {
        excludeKeywords.push(assertNonEmptyKeyword(exclude.domainKeywords));
      } else {
        for (const kw of exclude.domainKeywords) {
          excludeKeywords.push(assertNonEmptyKeyword(kw));
        }
      }
      if (excludeKeywords.length > 0) {
        excludeKwFilter = createKeywordFilter(excludeKeywords);
      }
    }
  }

  let coverExact: Set<string> | null = null;
  let coverSuffixTrie: HostnameSmolTrie | null = null;
  let coverKwFilter: ((value: string) => boolean) | null = null;

  const coveredBy = options?.coveredBy;
  if (coveredBy && coveredBy.length > 0) {
    const coverKeywords: string[] = [];
    for (let i = 0, len = coveredBy.length; i < len; i++) {
      const cov: unknown = coveredBy[i];
      if (
        cov === null
        || typeof cov !== 'object'
        || cov instanceof RuleSet
        || RULESET_BRAND in cov
        || typeof (cov as { compile?: unknown }).compile === 'function'
      ) {
        throw new TypeError('coveredBy accepts compiled IR or DomainCoverage projections, not a mutable RuleSet');
      }
      const coverage = cov as {
        readonly domains?: unknown,
        readonly domainSuffixes?: unknown,
        readonly domainKeywords?: unknown
      };
      if (coverage.domains !== undefined) {
        if (!Array.isArray(coverage.domains)) {
          throw new TypeError('coveredBy[].domains must be an array of strings');
        }
        if (coverage.domains.length > 0) {
          coverExact ??= new Set();
          for (let j = 0, dLen = coverage.domains.length; j < dLen; j++) {
            const d = normalizeExactDomain(coverage.domains[j] as string);
            if (d !== null) {
              coverExact.add(d);
            }
          }
        }
      }
      if (coverage.domainSuffixes !== undefined) {
        if (!Array.isArray(coverage.domainSuffixes)) {
          throw new TypeError('coveredBy[].domainSuffixes must be an array of strings');
        }
        if (coverage.domainSuffixes.length > 0) {
          coverSuffixTrie ??= new HostnameSmolTrie();
          for (let j = 0, sLen = coverage.domainSuffixes.length; j < sLen; j++) {
            const d = normalizeDomainSuffix(coverage.domainSuffixes[j] as string);
            if (d !== null) {
              coverSuffixTrie.addSubdomain(d);
            }
          }
        }
      }
      if (coverage.domainKeywords !== undefined) {
        if (!Array.isArray(coverage.domainKeywords)) {
          throw new TypeError('coveredBy[].domainKeywords must be an array of strings');
        }
        for (let j = 0, kLen = coverage.domainKeywords.length; j < kLen; j++) {
          coverKeywords.push(assertNonEmptyKeyword(coverage.domainKeywords[j] as string));
        }
      }
    }
    if (coverKeywords.length > 0) {
      coverKwFilter = createKeywordFilter(coverKeywords);
    }
  }

  const domains: string[] = [];
  const domainSuffixes: string[] = [];

  state.domainTrie.dump((d, includeSubdomain) => {
    if (excludeKwFilter?.(d)) {
      return;
    }
    if (includeSubdomain) {
      if (coverSuffixTrie?.match(d) || coverKwFilter?.(d)) {
        return;
      }
      domainSuffixes.push(d);
    } else {
      if (coverExact?.has(d) || coverSuffixTrie?.match(d) || coverKwFilter?.(d)) {
        return;
      }
      domains.push(d);
    }
  });

  domains.sort(compareDomain);
  domainSuffixes.sort(compareDomain);

  const domainKeywords: string[] = [];
  for (const kw of state.domainKeywords) {
    if (excludeKwFilter?.(kw) || coverKwFilter?.(kw)) {
      continue;
    }
    domainKeywords.push(kw);
  }
  domainKeywords.sort(compareCodeUnit);

  const domainWildcards: string[] = [];
  for (const wildcard of state.domainWildcards) {
    if (excludeKwFilter?.(wildcard)) {
      continue;
    }
    domainWildcards.push(wildcard);
  }
  domainWildcards.sort(compareCodeUnit);

  return {
    domains,
    domainSuffixes,
    domainKeywords,
    domainWildcards,
    userAgents: sortStrings(state.userAgents),
    processNames: sortStrings(state.processNames),
    processPaths: sortStrings(state.processPaths),
    urlRegexes: sortStrings(state.urlRegexes),
    sourceIpCidrs: sortStrings(state.sourceIpCidrs),
    sourcePorts: sortNumericIdentifiers(state.sourcePorts),
    destinationPorts: sortNumericIdentifiers(state.destinationPorts),
    protocols: sortStrings(state.protocols),
    ip: {
      ipv4: mergeCidrs(state.ipIpv4),
      ipv6: mergeCidrs(state.ipIpv6),
      asns: sortNumericIdentifiers(state.ipAsns),
      geoips: sortStrings(state.ipGeoips)
    },
    noResolve: {
      ipv4: mergeCidrs(state.noResolveIpv4),
      ipv6: mergeCidrs(state.noResolveIpv6),
      asns: sortNumericIdentifiers(state.noResolveAsns),
      geoips: sortStrings(state.noResolveGeoips)
    },
    passthrough: state.passthrough
  };
}
