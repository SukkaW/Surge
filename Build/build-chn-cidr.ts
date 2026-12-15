import { fetchRemoteTextLines } from './lib/fetch-text-by-line';
import { SpanCategory, task } from './trace';
import { RuleBuilder } from 'split-tunnel/ir';
import { writeIPList } from './lib/rules/output';
import { createFileDescription } from './constants/description';

const getChnCidrPromise = Promise.all([
  fetchRemoteTextLines('https://chnroutes2.cdn.skk.moe/chnroutes.txt', true),
  fetchRemoteTextLines('https://gaoyifan.github.io/china-operator-ip/china6.txt', true)
]);

export const buildChnCidr = task(require.main === module, __filename)(async (span) => {
  const [filteredCidr4, cidr6] = await span.traceChildPromise('download chnroutes2', getChnCidrPromise, SpanCategory.Network);

  // Can not use SHARED_DESCRIPTION here as different license
  const description = createFileDescription('CC BY-SA 2.0');

  return Promise.all([
    writeIPList(
      span,
      'china_ip',
      new RuleBuilder().bulkAddCidr4(filteredCidr4),
      {
        title: 'Sukka\'s Ruleset - Mainland China IPv4 CIDR',
        description,
        dataSources: ['https://chnroutes2.cdn.skk.moe/chnroutes.txt']
      },
      false
    ),
    writeIPList(
      span,
      'china_ip_ipv6',
      new RuleBuilder().bulkAddCidr6(cidr6),
      {
        title: 'Sukka\'s Ruleset - Mainland China IPv6 CIDR',
        description,
        dataSources: ['https://github.com/gaoyifan/china-operator-ip']
      },
      false
    )
  ]);
});
