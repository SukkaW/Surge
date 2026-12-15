import { escapeRegexp } from 'fast-escape-regexp';
import { appendArrayInPlace } from 'foxts/append-array-in-place';
import { RuleWriter } from '../writer.ts';
import type { RuleOutputMetadata } from '../writer.ts';

export class AdGuardHomeWriter extends RuleWriter {
  public readonly name = 'adguardhome';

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
    const date = metadata.date ?? new Date();
    const description = metadata.description ?? [];
    const contentHash = getContentHash?.() ?? null;
    const result: string[] = [
      `! Title: ${metadata.title}`,
      '! Last modified: ' + date.toUTCString()
    ];

    if (metadata.expires) {
      result.push(`! Expires: ${metadata.expires}`);
    }
    if (metadata.license) {
      result.push(`! License: ${metadata.license}`);
    }
    if (metadata.homepage) {
      result.push(`! Homepage: ${metadata.homepage}`);
    }

    result.push(`! Description: ${description.join(' ')}`);

    if (contentHash) {
      result.push(`! ${contentHash}`);
    }

    result.push('!');
    appendArrayInPlace(result, content);
    result.push('! EOF');

    return result;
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
