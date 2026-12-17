export type SingleOrMany<T> = T | Iterable<T>;

export interface IpRuleSink {
  addCidr(cidrs: SingleOrMany<string>): this,
  addCidr4(cidrs: SingleOrMany<string>): this,
  addCidr6(cidrs: SingleOrMany<string>): this,
  addIpAsn(asns: SingleOrMany<string | number>): this,
  addGeoip(countries: SingleOrMany<string>): this
}

export interface RuleSink extends IpRuleSink {
  readonly noResolve: IpRuleSink,
  addDomain(domains: SingleOrMany<string | null> | null): this,
  addDomainSuffix(domains: SingleOrMany<string | null> | null): this,
  addDomainKeyword(keywords: SingleOrMany<string>): this,
  addDomainWildcard(wildcards: SingleOrMany<string>): this,
  addProcessName(names: SingleOrMany<string>): this,
  addProcessPath(paths: SingleOrMany<string>): this,
  addUserAgent(userAgents: SingleOrMany<string>): this,
  addUrlRegex(regexes: SingleOrMany<string>): this,
  addSourceIpCidr(cidrs: SingleOrMany<string>): this,
  addSourcePort(ports: SingleOrMany<string | number>): this,
  addDestPort(ports: SingleOrMany<string | number>): this,
  addProtocol(protocols: SingleOrMany<string>): this,
  addPassthrough(dialect: string, rules: SingleOrMany<string>): this
}

export type RuleSource = (sink: RuleSink) => void;

export interface DomainExclusions {
  readonly domains?: SingleOrMany<string>,
  readonly domainSuffixes?: SingleOrMany<string>,
  readonly domainKeywords?: SingleOrMany<string>
}

export interface DomainCoverage {
  readonly domains?: readonly string[],
  readonly domainSuffixes?: readonly string[],
  readonly domainKeywords?: readonly string[]
}

export interface CompileOptions {
  readonly exclude?: DomainExclusions,
  readonly coveredBy?: readonly DomainCoverage[]
}

export interface IpRuleIR {
  readonly ipv4: readonly string[],
  readonly ipv6: readonly string[],
  readonly asns: readonly string[],
  readonly geoips: readonly string[]
}

export interface PassthroughRule {
  readonly dialect: string,
  readonly rule: string
}

export interface RuleIR {
  readonly domains: readonly string[],
  readonly domainSuffixes: readonly string[],
  readonly domainKeywords: readonly string[],
  readonly domainWildcards: readonly string[],
  readonly userAgents: readonly string[],
  readonly processNames: readonly string[],
  readonly processPaths: readonly string[],
  readonly urlRegexes: readonly string[],
  readonly sourceIpCidrs: readonly string[],
  readonly sourcePorts: readonly string[],
  readonly destinationPorts: readonly string[],
  readonly protocols: readonly string[],
  readonly ip: IpRuleIR,
  readonly noResolve: IpRuleIR,
  readonly passthrough: readonly PassthroughRule[]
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
  | 'passthrough';

export interface Artifact {
  readonly content: string | null,
  readonly contentHash: string | null,
  readonly unsupported: Readonly<Partial<Record<RuleKind, number>>>
}

export interface HashBannerMetadata {
  readonly title: string,
  readonly description?: readonly string[],
  readonly dataSources?: Iterable<string>,
  readonly date?: Date
}
