import { tracingChannel } from 'node:diagnostics_channel';
import { fastStringArrayJoin } from 'foxts/fast-string-array-join';
import { isProbablyIpv4 } from 'foxts/is-probably-ip';
import picocolors from 'picocolors';
import type { Artifact, RuleIR } from 'split-tunnel';
import { TRACE_CHANNELS } from 'split-tunnel/trace';
import type { EmitTraceContext } from 'split-tunnel/trace';
import { normalizeDomain } from '../normalize-domain';

const rChar = /([a-z])\?/g;
const rWildcard = /\*+/g;
const rPattern = /\((?:([^()|]+)\|)+([^()|]*)\)/g;

const emitChannel = tracingChannel<EmitTraceContext>(TRACE_CHANNELS.emit);

function renderMitmSgmodule(ir: RuleIR): Artifact {
  const rules = new Set<string>();
  const urlRegexes = ir.urlRegexes;
  const urlRegexResults: Array<{ origin: string, processed: string[] }> = [];
  const parsedFailures: Array<[original: string, processed: string]> = [];
  const parsed: Array<[original: string, domain: string]> = [];

  for (let i = 0, len = urlRegexes.length; i < len; i++) {
    let urlRegex = urlRegexes[i];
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

      for (let j = 0, mLen = matches.length; j < mLen; j++) {
        const match = matches[j];
        const [fullMatch, ...options] = match;

        processed = replaceVariant(processed, fullMatch, options);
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
    rules.add(parsed[i][1]);
  }

  if (rules.size === 0) {
    return {
      content: null,
      contentHash: null,
      unsupported: {}
    };
  }

  const lines = [
    '#!name=[Sukka] Surge Reject MITM',
    `#!desc=为 URL Regex 规则组启用 MITM (size: ${rules.size})`,
    '',
    '[MITM]',
    'hostname = %APPEND% ' + Array.from(rules).join(', ')
  ];

  return {
    content: fastStringArrayJoin(lines, '\n') + '\n',
    contentHash: null,
    unsupported: {}
  };
}

export function emitSurgeMitmSgmodule(ir: RuleIR): Artifact {
  return emitChannel.traceSync(() => renderMitmSgmodule(ir), {
    backend: 'surge',
    format: 'mitm-sgmodule'
  });
}
