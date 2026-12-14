import { escapeRegexp } from 'fast-escape-regexp';
import { RuleWriter } from '../writer.ts';

export class AdGuardHomeWriter extends RuleWriter {
  public readonly name = 'adguardhome';

  private readonly result: string[] = [];

  public toLines(): string[] {
    return this.result;
  }

  override writeDomain(domain: string): void {
    this.result.push(`|${domain}^`);
  }

  override writeDomainSuffix(domain: string): void {
    this.result.push(`||${domain}^`);
  }

  override writeDomainKeywords(keywords: Set<string>): void {
    for (const keyword of keywords) {
      this.result.push(`/${escapeRegexp(keyword, false)}/`);
    }
  }

  override writeDomainWildcard(wildcard: string): void {
    const processed = wildcard.replaceAll('?', '*');
    if (processed.startsWith('*.')) {
      this.result.push(`||${processed.slice(2)}^`);
    } else {
      this.result.push(`|${processed}^`);
    }
  }

  override writeIpCidrs(ipCidrs: string[], noResolve: boolean): void {
    if (noResolve) {
      // AdGuard Home matches resolved IPs, so no-resolve semantics cannot be represented
      super.writeIpCidrs(ipCidrs, noResolve);
      return;
    }
    for (let i = 0, len = ipCidrs.length; i < len; i++) {
      const ipcidr = ipCidrs[i];
      if (ipcidr.endsWith('/32')) {
        this.result.push(`||${ipcidr.slice(0, -3)}`);
      } else {
        this.result.push(`||${ipcidr}^`);
      }
    }
  }

  override writeIpCidr6s(ipCidr6s: string[], noResolve: boolean): void {
    if (noResolve) {
      // AdGuard Home matches resolved IPs, so no-resolve semantics cannot be represented
      super.writeIpCidr6s(ipCidr6s, noResolve);
      return;
    }
    for (let i = 0, len = ipCidr6s.length; i < len; i++) {
      const ipcidr = ipCidr6s[i];
      if (ipcidr.endsWith('/128')) {
        this.result.push(`||${ipcidr.slice(0, -4)}`);
      } else {
        this.result.push(`||${ipcidr}`);
      }
    }
  }
}
