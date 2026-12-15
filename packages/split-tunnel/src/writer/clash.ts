import { appendArrayInPlace } from 'foxts/append-array-in-place';
import { appendSetElementsToArray } from 'foxts/append-set-elements-to-array';
import { fastIpVersion } from 'foxts/fast-ip-version';
import { RuleWriter } from '../writer.ts';
import type { RuleOutputMetadata } from '../writer.ts';
import { formatHashBanner } from './hash-banner.ts';

export class ClashDomainSetWriter extends RuleWriter {
  public readonly name = 'clash domainset';

  private readonly result: string[] = [];

  public toLines(): string[] {
    return this.result;
  }

  // eslint-disable-next-line @typescript-eslint/class-methods-use-this -- overrides RuleWriter#formatBanner
  public override formatBanner(
    metadata: RuleOutputMetadata,
    content: string[],
    getContentHash?: () => string
  ): string[] {
    return formatHashBanner(metadata, content, getContentHash?.() ?? null);
  }

  override writeDomain(domain: string): void {
    this.result.push(domain);
  }

  override writeDomainSuffix(domain: string): void {
    this.result.push('+.' + domain);
  }
}

export class ClashIpSetWriter extends RuleWriter {
  public readonly name = 'clash ipcidr';

  private readonly result: string[] = [];

  public toLines(): string[] {
    return this.result;
  }

  // eslint-disable-next-line @typescript-eslint/class-methods-use-this -- overrides RuleWriter#formatBanner
  public override formatBanner(
    metadata: RuleOutputMetadata,
    content: string[],
    getContentHash?: () => string
  ): string[] {
    return formatHashBanner(metadata, content, getContentHash?.() ?? null);
  }

  override writeIpCidrs(ipCidrs: string[]): void {
    appendArrayInPlace(this.result, ipCidrs);
  }

  override writeIpCidr6s(ipCidr6s: string[]): void {
    appendArrayInPlace(this.result, ipCidr6s);
  }
}

export class ClashClassicRuleSetWriter extends RuleWriter {
  public readonly name: string = 'clash classic ruleset';

  private readonly result: string[] = [];

  public toLines(): string[] {
    return this.result;
  }

  // eslint-disable-next-line @typescript-eslint/class-methods-use-this -- overrides RuleWriter#formatBanner
  public override formatBanner(
    metadata: RuleOutputMetadata,
    content: string[],
    getContentHash?: () => string
  ): string[] {
    return formatHashBanner(metadata, content, getContentHash?.() ?? null);
  }

  override writeDomain(domain: string): void {
    this.result.push('DOMAIN,' + domain);
  }

  override writeDomainSuffix(domain: string): void {
    this.result.push('DOMAIN-SUFFIX,' + domain);
  }

  override writeDomainKeywords(keywords: Set<string>): void {
    appendSetElementsToArray(this.result, keywords, i => `DOMAIN-KEYWORD,${i}`);
  }

  override writeDomainWildcard(wildcard: string): void {
    this.result.push(`DOMAIN-WILDCARD,${wildcard}`);
  }

  override writeProcessNames(processNames: Set<string>): void {
    appendSetElementsToArray(this.result, processNames, i => `PROCESS-NAME,${i}`);
  }

  override writeProcessPaths(processPaths: Set<string>): void {
    appendSetElementsToArray(this.result, processPaths, i => `PROCESS-PATH,${i}`);
  }

  override writeIpCidrs(ipCidrs: string[], noResolve: boolean): void {
    for (let i = 0, len = ipCidrs.length; i < len; i++) {
      this.result.push(`IP-CIDR,${ipCidrs[i]}${noResolve ? ',no-resolve' : ''}`);
    }
  }

  override writeIpCidr6s(ipCidr6s: string[], noResolve: boolean): void {
    for (let i = 0, len = ipCidr6s.length; i < len; i++) {
      this.result.push(`IP-CIDR6,${ipCidr6s[i]}${noResolve ? ',no-resolve' : ''}`);
    }
  }

  override writeGeoip(geoips: Set<string>, noResolve: boolean): void {
    appendSetElementsToArray(this.result, geoips, i => `GEOIP,${i}${noResolve ? ',no-resolve' : ''}`);
  }

  override writeIpAsns(asns: Set<string>, noResolve: boolean): void {
    appendSetElementsToArray(this.result, asns, i => `IP-ASN,${i}${noResolve ? ',no-resolve' : ''}`);
  }

  override writeSourceIpCidrs(sourceIpCidrs: string[]): void {
    for (let i = 0, len = sourceIpCidrs.length; i < len; i++) {
      const value = sourceIpCidrs[i];
      if (value.includes('/')) {
        this.result.push(`SRC-IP-CIDR,${value}`);
        continue;
      }
      const v = fastIpVersion(value);
      if (v === 4) {
        this.result.push(`SRC-IP-CIDR,${value}/32`);
        continue;
      }
      if (v === 6) {
        this.result.push(`SRC-IP-CIDR6,${value}/128`);
        continue;
      }
      super.writeSourceIpCidrs([value]);
    }
  }

  override writeSourcePorts(ports: Set<string>): void {
    appendSetElementsToArray(this.result, ports, i => `SRC-PORT,${i}`);
  }

  override writeDestinationPorts(ports: Set<string>): void {
    appendSetElementsToArray(this.result, ports, i => `DST-PORT,${i}`);
  }

  override writeProtocols(protocols: Set<string>): void {
    // Mihomo only matches UDP/TCP: https://wiki.metacubex.one/en/config/rules/#network
    let supported = 0;
    if (protocols.has('UDP')) {
      this.result.push('NETWORK,UDP');
      supported++;
    }
    if (protocols.has('TCP')) {
      this.result.push('NETWORK,TCP');
      supported++;
    }
    if (protocols.size > supported) {
      const unsupported = new Set<string>();
      for (const protocol of protocols) {
        if (protocol !== 'UDP' && protocol !== 'TCP') {
          unsupported.add(protocol);
        }
      }
      super.writeProtocols(unsupported);
    }
  }
}
