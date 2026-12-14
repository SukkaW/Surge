import { RuleWriter } from 'split-tunnel/writer';
import { SurgeDomainSetWriter, SurgeRuleSetWriter } from 'split-tunnel/writer/surge';
import { isProbablyIpv4 } from 'foxts/is-probably-ip';
import picocolors from 'picocolors';
import { BaseWriteStrategy } from './base';
import { normalizeDomain } from '../normalize-domain';
import { OUTPUT_MODULES_DIR, OUTPUT_SURGE_DIR } from '../../constants/dir';
import { withBannerArray, withIdentityContent } from '../misc';
import { MARKER_DOMAIN } from '../../constants/description';

const rChar = /([a-z])\?/g;
const rWildcard = /\*+/g;
const rPattern = /\((?:([^()|]+)\|)+([^()|]*)\)/g;

export class SurgeDomainSet extends BaseWriteStrategy {
  readonly fileExtension = 'conf';
  type = 'domainset';

  public readonly writer = new SurgeDomainSetWriter();

  constructor(outputDir = OUTPUT_SURGE_DIR) {
    super(outputDir);
    this.writer.writeDomain(MARKER_DOMAIN);
  }

  withPadding = withBannerArray;
}

export class SurgeRuleSet extends BaseWriteStrategy {
  readonly fileExtension = 'conf';

  public readonly writer = new SurgeRuleSetWriter();

  constructor(
    /** Surge RULE-SET can be both ip or non_ip, so this needs to be specified */
    public readonly type: 'ip' | 'non_ip' | (string & {}),
    public readonly outputDir = OUTPUT_SURGE_DIR
  ) {
    super(outputDir);
    this.writer.writeDomain(MARKER_DOMAIN);
  }

  withPadding = withBannerArray;
}

class SurgeMitmSgmoduleWriter extends RuleWriter {
  public readonly name = 'surge sgmodule';

  private readonly rules = new Set<string>();

  public toLines(): string[] | null {
    if (this.rules.size === 0) {
      return null;
    }

    return [
      '#!name=[Sukka] Surge Reject MITM',
      `#!desc=为 URL Regex 规则组启用 MITM (size: ${this.rules.size})`,
      '',
      '[MITM]',
      'hostname = %APPEND% ' + Array.from(this.rules).join(', ')
    ];
  }

  override writeUrlRegexes(urlRegexes: Set<string>): void {
    const urlRegexResults: Array<{ origin: string, processed: string[] }> = [];

    const parsedFailures: Array<[original: string, processed: string]> = [];
    const parsed: Array<[original: string, domain: string]> = [];

    for (let urlRegex of urlRegexes) {
      if (
        urlRegex.startsWith('http://')
        || urlRegex.startsWith('^http://')
      ) {
        continue;
      }
      if (urlRegex.startsWith('^https?://')) {
        urlRegex = urlRegex.slice(10);
      }
      if (urlRegex.startsWith('^https://')) {
        urlRegex = urlRegex.slice(9);
      }

      const potentialHostname = urlRegex.slice(0, urlRegex.indexOf('/'))
        // pre process regex
        .replaceAll(String.raw`\.`, '.')
        .replaceAll('.+', '*')
        .replaceAll(rChar, '($1|)')
        // convert regex to surge hostlist syntax
        .replaceAll('([a-z])', '?')
        .replaceAll(String.raw`\d`, '?')
        .replaceAll(rWildcard, '*');

      let processed: string[] = [potentialHostname];

      const matches = [...potentialHostname.matchAll(rPattern)];

      if (matches.length > 0) {
        const replaceVariant = (combinations: string[], fullMatch: string, options: string[]): string[] => {
          const newCombinations: string[] = [];

          combinations.forEach(combination => {
            options.forEach(option => {
              newCombinations.push(combination.replace(fullMatch, option));
            });
          });

          return newCombinations;
        };

        for (let i = 0, len = matches.length; i < len; i++) {
          const match = matches[i];
          const [_, ...options] = match;

          processed = replaceVariant(processed, _, options);
        }
      }

      urlRegexResults.push({
        origin: potentialHostname,
        processed
      });
    }

    for (let i = 0, len = urlRegexResults.length; i < len; i++) {
      const result = urlRegexResults[i];
      for (let j = 0, len2 = result.processed.length; j < len2; j++) {
        const processed = result.processed[j];
        if (
          normalizeDomain(
            processed
              .replaceAll('*', 'a')
              .replaceAll('?', 'b')
          )
        ) {
          parsed.push([result.origin, processed]);
        } else if (!isProbablyIpv4(processed)) {
          parsedFailures.push([result.origin, processed]);
        }
      }
    }

    if (parsedFailures.length > 0) {
      console.error(picocolors.bold('Parsed Failed'));
      console.table(parsedFailures);
    }

    for (let i = 0, len = parsed.length; i < len; i++) {
      this.rules.add(parsed[i][1]);
    }
  }
}

export class SurgeMitmSgmodule extends BaseWriteStrategy {
  readonly fileExtension = 'sgmodule';
  readonly type = '';

  public readonly writer = new SurgeMitmSgmoduleWriter();

  // #!desc only carries a size derived from the rules, no volatile date
  protected override readonly skipCompareOnCI = true;

  withPadding = withIdentityContent;

  constructor(moduleName: string, outputDir = OUTPUT_MODULES_DIR) {
    super(outputDir);
    this.withFilename(moduleName);
  }
}
