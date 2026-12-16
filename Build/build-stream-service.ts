// @ts-check
import { RuleSet } from 'split-tunnel';
import { surgeRuleset } from './lib/ingest-surge';
import type { Span } from './trace';
import { SpanCategory, task } from './trace';

import { ALL, NORTH_AMERICA, EU, HK, TW, JP, KR } from '../Source/stream';
import { SHARED_DESCRIPTION } from './constants/description';
import { output } from './lib/rules/output';

function createRulesetForStreamService(
  span: Span,
  fileId: string, title: string,
  streamServices: Array<import('../Source/stream').StreamService>
) {
  const description = [
    ...SHARED_DESCRIPTION,
    '',
    ...streamServices.map((i) => `- ${i.name}`)
  ];

  const out = output(span);
  const nonIp = new RuleSet();
  const ip = new RuleSet();
  for (let i = 0, len = streamServices.length; i < len; i++) {
    const service = streamServices[i];
    nonIp.ingest(surgeRuleset(service.rules));
    if (service.ip) {
      ip.noResolve.addCidr4(service.ip.v4).addCidr6(service.ip.v6);
    }
  }

  return [
    // Domains
    out(`non_ip/${fileId}`).write(span.traceChildSync('build RuleIR', () => nonIp.compile(), SpanCategory.Compute), {
      title: `Sukka's Ruleset - Stream Services: ${title}`,
      description
    }),
    // IP
    out(`ip/${fileId}`).write(span.traceChildSync('build RuleIR', () => ip.compile(), SpanCategory.Compute), {
      title: `Sukka's Ruleset - Stream Services IPs: ${title}`,
      description
    })
  ];
}

export const buildStreamService = task(require.main === module, __filename)(async (span) => Promise.all([
  createRulesetForStreamService(span, 'stream', 'All', ALL),
  createRulesetForStreamService(span, 'stream_us', 'North America', NORTH_AMERICA),
  createRulesetForStreamService(span, 'stream_eu', 'Europe', EU),
  createRulesetForStreamService(span, 'stream_hk', 'Hong Kong', HK),
  createRulesetForStreamService(span, 'stream_tw', 'Taiwan', TW),
  createRulesetForStreamService(span, 'stream_jp', 'Japan', JP),
  // createRulesetForStreamService('stream_au', 'Oceania', AU),
  createRulesetForStreamService(span, 'stream_kr', 'Korean', KR)
  // createRulesetForStreamService('stream_south_east_asia', 'South East Asia', SOUTH_EAST_ASIA)
].flat()));
