// @ts-check
import { RuleBuilder } from 'split-tunnel/ir';
import { ingestSurgeRuleset } from 'split-tunnel/ingest/surge';
import type { Span } from './trace';
import { task } from './trace';

import { ALL, NORTH_AMERICA, EU, HK, TW, JP, KR } from '../Source/stream';
import { SHARED_DESCRIPTION } from './constants/description';
import { writeRuleset } from './lib/rules/output';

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

  const nonIpBuilder = new RuleBuilder();
  ingestSurgeRuleset(nonIpBuilder, streamServices.flatMap((i) => i.rules));

  const ipBuilder = new RuleBuilder()
    .bulkAddCidr4(streamServices.flatMap(i => i.ip?.v4 ?? []), true)
    .bulkAddCidr6(streamServices.flatMap(i => i.ip?.v6 ?? []), true);

  return [
    // Domains
    writeRuleset(span, fileId, 'non_ip', nonIpBuilder, {
      title: `Sukka's Ruleset - Stream Services: ${title}`,
      description
    }),
    // IP
    writeRuleset(span, fileId, 'ip', ipBuilder, {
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
