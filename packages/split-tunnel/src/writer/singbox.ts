import { appendArrayInPlace } from 'foxts/append-array-in-place';
import { fastStringArrayJoin } from 'foxts/fast-string-array-join';
import { RuleWriter } from '../writer.ts';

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

export class SingboxWriter extends RuleWriter {
  public readonly name = 'singbox';

  private readonly singbox: SingboxHeadlessRule = {
    domain: [],
    domain_suffix: []
  };

  public get rule(): Readonly<SingboxHeadlessRule> {
    return this.singbox;
  }

  public toLines(): string[] {
    return singboxSourceToLines(this.singbox);
  }

  override writeDomain(domain: string): void {
    this.singbox.domain.push(domain);
  }

  override writeDomainSuffix(domain: string): void {
    this.singbox.domain_suffix.push(domain);
  }

  override writeDomainKeywords(keywords: Set<string>): void {
    appendArrayInPlace(
      this.singbox.domain_keyword ??= [],
      Array.from(keywords)
    );
  }

  override writeIpCidrs(ipCidrs: string[]): void {
    appendArrayInPlace(
      this.singbox.ip_cidr ??= [],
      ipCidrs
    );
  }

  override writeIpCidr6s(ipCidr6s: string[]): void {
    appendArrayInPlace(
      this.singbox.ip_cidr ??= [],
      ipCidr6s
    );
  }
}
