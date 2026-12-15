import { appendSetElementsToArray } from 'foxts/append-set-elements-to-array';
import { RuleWriter } from '../writer.ts';
import type { RuleOutputMetadata } from '../writer.ts';
import { formatHashBanner } from './hash-banner.ts';

export class SurfboardRuleSetWriter extends RuleWriter {
  public readonly name = 'surfboard for android ruleset';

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

  override writeProcessNames(processNames: Set<string>): void {
    appendSetElementsToArray(this.result, processNames, i => `PROCESS-NAME,${i}`);
  }

  override writeProcessPaths(processPaths: Set<string>): void {
    appendSetElementsToArray(this.result, processPaths, i => `PROCESS-NAME,${i}`);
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

  override writeSourceIpCidrs(sourceIpCidrs: string[]): void {
    for (let i = 0, len = sourceIpCidrs.length; i < len; i++) {
      this.result.push(`SRC-IP,${sourceIpCidrs[i]}`);
    }
  }

  override writeSourcePorts(ports: Set<string>): void {
    // https://getsurfboard.com/docs/profile-format/rule/misc
    appendSetElementsToArray(this.result, ports, i => `IN-PORT,${i}`);
  }

  override writeDestinationPorts(ports: Set<string>): void {
    appendSetElementsToArray(this.result, ports, i => `DEST-PORT,${i}`);
  }

  override writeProtocols(protocols: Set<string>): void {
    appendSetElementsToArray(this.result, protocols, i => `PROTOCOL,${i}`);
  }
}
