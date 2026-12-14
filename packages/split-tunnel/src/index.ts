import { HostnameSmolTrie } from 'hntrie/smol';
import { fastIpVersion } from 'foxts/fast-ip-version';

/**
 * Plain, structured-clone-friendly snapshot of all rules accumulated in a {@link RuleBuilder}.
 *
 * `domains` uses a leading `.` prefix to distinguish domain-suffix entries (matching a domain
 * and all of its subdomains) from exact domain entries.
 */
export interface RuleIR {
  domains: string[],
  domainKeywords: string[],
  whitelistKeywords: string[],
  domainWildcards: string[],
  userAgents: string[],
  processNames: string[],
  processPaths: string[],
  urlRegexes: string[],
  ipCidrs: string[],
  ipCidrsNoResolve: string[],
  ipCidr6s: string[],
  ipCidr6sNoResolve: string[],
  ipAsns: string[],
  ipAsnsNoResolve: string[],
  geoips: string[],
  geoipsNoResolve: string[],
  sourceIpCidrs: string[],
  sourcePorts: string[],
  destPorts: string[],
  protocols: string[],
  otherRules: string[]
}

/**
 * Format-agnostic programmatic builder holding the universal split-tunnel rule IR.
 */
export class RuleBuilder {
  public domainTrie = new HostnameSmolTrie();

  protected domainKeywords = new Set<string>();
  protected whitelistKeywords = new Set<string>();
  protected domainWildcards = new Set<string>();

  protected userAgents = new Set<string>();
  protected processNames = new Set<string>();
  protected processPaths = new Set<string>();
  protected urlRegexes = new Set<string>();

  protected ipCidrs = new Set<string>();
  protected ipCidrsNoResolve = new Set<string>();
  protected ipCidr6s = new Set<string>();
  protected ipCidr6sNoResolve = new Set<string>();
  protected ipAsns = new Set<string>();
  protected ipAsnsNoResolve = new Set<string>();
  protected geoips = new Set<string>();
  protected geoipsNoResolve = new Set<string>();

  protected sourceIpCidrs = new Set<string>();
  protected sourcePorts = new Set<string>();
  protected destPorts = new Set<string>();
  protected protocols = new Set<string>();

  protected otherRules: string[] = [];

  addDomain(domain: string): this {
    this.domainTrie.add(domain);
    return this;
  }

  bulkAddDomain(domains: Iterable<string | null>): this {
    if (Array.isArray(domains)) {
      for (let i = 0, len = domains.length; i < len; i++) {
        const d = domains[i];
        if (d !== null) {
          this.domainTrie.add(d);
        }
      }
      return this;
    }
    for (const d of domains) {
      if (d !== null) {
        this.domainTrie.add(d);
      }
    }
    return this;
  }

  addDomainSuffix(domain: string): this {
    if (domain.charCodeAt(0) === 46 /* '.' */) {
      this.domainTrie.addSubdomain(domain.slice(1));
    } else {
      this.domainTrie.addSubdomain(domain);
    }
    return this;
  }

  bulkAddDomainSuffix(domains: Iterable<string | null>): this {
    if (Array.isArray(domains)) {
      for (let i = 0, len = domains.length; i < len; i++) {
        const d = domains[i];
        if (d !== null) {
          this.addDomainSuffix(d);
        }
      }
      return this;
    }
    for (const d of domains) {
      if (d !== null) {
        this.addDomainSuffix(d);
      }
    }
    return this;
  }

  whitelistDomain(domain: string): this {
    this.domainTrie.whitelist(domain);
    return this;
  }

  bulkWhitelistDomain(domains: Iterable<string>): this {
    if (Array.isArray(domains)) {
      for (let i = 0, len = domains.length; i < len; i++) {
        this.domainTrie.whitelist(domains[i]);
      }
      return this;
    }
    for (const d of domains) {
      this.domainTrie.whitelist(d);
    }
    return this;
  }

  addDomainKeyword(keyword: string): this {
    this.domainKeywords.add(keyword);
    return this;
  }

  bulkAddDomainKeyword(keywords: Iterable<string>): this {
    addStringsToSet(this.domainKeywords, keywords);
    return this;
  }

  whitelistKeyword(keyword: string): this {
    this.whitelistKeywords.add(keyword);
    return this;
  }

  bulkWhitelistKeyword(keywords: Iterable<string>): this {
    addStringsToSet(this.whitelistKeywords, keywords);
    return this;
  }

  addDomainWildcard(wildcard: string): this {
    this.domainWildcards.add(wildcard);
    return this;
  }

  bulkAddDomainWildcard(wildcards: Iterable<string>): this {
    addStringsToSet(this.domainWildcards, wildcards);
    return this;
  }

  addUserAgent(userAgent: string): this {
    this.userAgents.add(userAgent);
    return this;
  }

  bulkAddUserAgent(userAgents: Iterable<string>): this {
    addStringsToSet(this.userAgents, userAgents);
    return this;
  }

  addProcessName(processName: string): this {
    this.processNames.add(processName);
    return this;
  }

  bulkAddProcessName(processNames: Iterable<string>): this {
    addStringsToSet(this.processNames, processNames);
    return this;
  }

  addProcessPath(processPath: string): this {
    this.processPaths.add(processPath);
    return this;
  }

  bulkAddProcessPath(processPaths: Iterable<string>): this {
    addStringsToSet(this.processPaths, processPaths);
    return this;
  }

  addUrlRegex(regex: string): this {
    this.urlRegexes.add(regex);
    return this;
  }

  bulkAddUrlRegex(regexes: Iterable<string>): this {
    addStringsToSet(this.urlRegexes, regexes);
    return this;
  }

  addCidr(cidr: string, noResolve = false): this {
    const version = fastIpVersion(cidr);
    if (version === 0) return this;

    const target = version === 4
      ? (noResolve ? this.ipCidrsNoResolve : this.ipCidrs)
      : (noResolve ? this.ipCidr6sNoResolve : this.ipCidr6s);

    target.add(ipToCidr(cidr, version));
    return this;
  }

  bulkAddCidr(cidrs: Iterable<string>, noResolve = false): this {
    const list4 = noResolve ? this.ipCidrsNoResolve : this.ipCidrs;
    const list6 = noResolve ? this.ipCidr6sNoResolve : this.ipCidr6s;

    if (Array.isArray(cidrs)) {
      for (let i = 0, len = cidrs.length; i < len; i++) {
        const cidr = cidrs[i];
        const version = fastIpVersion(cidr);
        if (version === 4) {
          list4.add(ipToCidr(cidr, 4));
        } else if (version === 6) {
          list6.add(ipToCidr(cidr, 6));
        }
      }
      return this;
    }

    for (const cidr of cidrs) {
      const version = fastIpVersion(cidr);
      if (version === 4) {
        list4.add(ipToCidr(cidr, 4));
      } else if (version === 6) {
        list6.add(ipToCidr(cidr, 6));
      }
    }
    return this;
  }

  addCidr4(cidr: string, noResolve = false): this {
    (noResolve ? this.ipCidrsNoResolve : this.ipCidrs).add(ipToCidr(cidr, 4));
    return this;
  }

  bulkAddCidr4(cidrs: Iterable<string>, noResolve = false): this {
    const target = noResolve ? this.ipCidrsNoResolve : this.ipCidrs;
    if (Array.isArray(cidrs)) {
      for (let i = 0, len = cidrs.length; i < len; i++) {
        target.add(ipToCidr(cidrs[i], 4));
      }
      return this;
    }
    for (const cidr of cidrs) {
      target.add(ipToCidr(cidr, 4));
    }
    return this;
  }

  addCidr6(cidr: string, noResolve = false): this {
    (noResolve ? this.ipCidr6sNoResolve : this.ipCidr6s).add(ipToCidr(cidr, 6));
    return this;
  }

  bulkAddCidr6(cidrs: Iterable<string>, noResolve = false): this {
    const target = noResolve ? this.ipCidr6sNoResolve : this.ipCidr6s;
    if (Array.isArray(cidrs)) {
      for (let i = 0, len = cidrs.length; i < len; i++) {
        target.add(ipToCidr(cidrs[i], 6));
      }
      return this;
    }
    for (const cidr of cidrs) {
      target.add(ipToCidr(cidr, 6));
    }
    return this;
  }

  addIpAsn(asn: string | number, noResolve = false): this {
    (noResolve ? this.ipAsnsNoResolve : this.ipAsns).add(typeof asn === 'number' ? String(asn) : asn);
    return this;
  }

  bulkAddIpAsn(asns: Iterable<string | number>, noResolve = false): this {
    addStringOrNumbersToSet(noResolve ? this.ipAsnsNoResolve : this.ipAsns, asns);
    return this;
  }

  addGeoip(country: string, noResolve = false): this {
    (noResolve ? this.geoipsNoResolve : this.geoips).add(country);
    return this;
  }

  bulkAddGeoip(countries: Iterable<string>, noResolve = false): this {
    addStringsToSet(noResolve ? this.geoipsNoResolve : this.geoips, countries);
    return this;
  }

  addSourceIpCidr(ipOrCidr: string): this {
    this.sourceIpCidrs.add(ipOrCidr);
    return this;
  }

  bulkAddSourceIpCidr(ipOrCidrs: Iterable<string>): this {
    addStringsToSet(this.sourceIpCidrs, ipOrCidrs);
    return this;
  }

  addSourcePort(port: string | number): this {
    this.sourcePorts.add(typeof port === 'number' ? String(port) : port);
    return this;
  }

  bulkAddSourcePort(ports: Iterable<string | number>): this {
    addStringOrNumbersToSet(this.sourcePorts, ports);
    return this;
  }

  addDestPort(port: string | number): this {
    this.destPorts.add(typeof port === 'number' ? String(port) : port);
    return this;
  }

  bulkAddDestPort(ports: Iterable<string | number>): this {
    addStringOrNumbersToSet(this.destPorts, ports);
    return this;
  }

  addProtocol(protocol: string): this {
    this.protocols.add(protocol.toUpperCase());
    return this;
  }

  bulkAddProtocol(protocols: Iterable<string>): this {
    if (Array.isArray(protocols)) {
      for (let i = 0, len = protocols.length; i < len; i++) {
        this.protocols.add(protocols[i].toUpperCase());
      }
      return this;
    }
    for (const protocol of protocols) {
      this.protocols.add(protocol.toUpperCase());
    }
    return this;
  }

  addOtherRule(rule: string): this {
    this.otherRules.push(rule);
    return this;
  }

  bulkAddOtherRule(rules: Iterable<string>): this {
    if (Array.isArray(rules)) {
      for (let i = 0, len = rules.length; i < len; i++) {
        this.otherRules.push(rules[i]);
      }
      return this;
    }
    for (const rule of rules) {
      this.otherRules.push(rule);
    }
    return this;
  }

  dumpDomains(): string[] {
    const domains: string[] = [];
    this.domainTrie.dump((domain, includeSubdomain) => {
      domains.push(includeSubdomain ? '.' + domain : domain);
    });
    return domains;
  }

  toIR(): RuleIR {
    return {
      domains: this.dumpDomains(),
      domainKeywords: Array.from(this.domainKeywords),
      whitelistKeywords: Array.from(this.whitelistKeywords),
      domainWildcards: Array.from(this.domainWildcards),
      userAgents: Array.from(this.userAgents),
      processNames: Array.from(this.processNames),
      processPaths: Array.from(this.processPaths),
      urlRegexes: Array.from(this.urlRegexes),
      ipCidrs: Array.from(this.ipCidrs),
      ipCidrsNoResolve: Array.from(this.ipCidrsNoResolve),
      ipCidr6s: Array.from(this.ipCidr6s),
      ipCidr6sNoResolve: Array.from(this.ipCidr6sNoResolve),
      ipAsns: Array.from(this.ipAsns),
      ipAsnsNoResolve: Array.from(this.ipAsnsNoResolve),
      geoips: Array.from(this.geoips),
      geoipsNoResolve: Array.from(this.geoipsNoResolve),
      sourceIpCidrs: Array.from(this.sourceIpCidrs),
      sourcePorts: Array.from(this.sourcePorts),
      destPorts: Array.from(this.destPorts),
      protocols: Array.from(this.protocols),
      otherRules: this.otherRules.slice()
    };
  }
}

function ipToCidr(ip: string, version: 4 | 6): string {
  if (ip.includes('/')) return ip;
  return version === 4 ? ip + '/32' : ip + '/128';
}

function addStringsToSet(target: Set<string>, items: Iterable<string>): void {
  if (Array.isArray(items)) {
    for (let i = 0, len = items.length; i < len; i++) {
      target.add(items[i]);
    }
    return;
  }
  for (const item of items) {
    target.add(item);
  }
}

function addStringOrNumbersToSet(target: Set<string>, items: Iterable<string | number>): void {
  if (Array.isArray(items)) {
    for (let i = 0, len = items.length; i < len; i++) {
      const item = items[i];
      target.add(typeof item === 'number' ? String(item) : item);
    }
    return;
  }
  for (const item of items) {
    target.add(typeof item === 'number' ? String(item) : item);
  }
}
