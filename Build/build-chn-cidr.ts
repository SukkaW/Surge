import { fetchRemoteTextLines } from './lib/fetch-text-by-line';
import { SpanCategory, task } from './trace';
import { RuleSet } from 'split-tunnel';
import { output } from './lib/rules/output';
import { createFileDescription } from './constants/description';

const getChnCidrPromise = Promise.all([
  fetchRemoteTextLines('https://chnroutes2.cdn.skk.moe/chnroutes.txt', true),
  fetchRemoteTextLines('https://gaoyifan.github.io/china-operator-ip/china6.txt', true)
]);

export const buildChnCidr = task(require.main === module, __filename)(async (span) => {
  const [filteredCidr4, cidr6] = await span.traceChildPromise('download chnroutes2', getChnCidrPromise, SpanCategory.Network);

  // Can not use SHARED_DESCRIPTION here as different license
  const description = createFileDescription('CC BY-SA 2.0');
  const out = output(span);
  const china4IR = span.traceChildSync('build RuleIR', () => new RuleSet().addCidr4(filteredCidr4).compile(), SpanCategory.Compute);
  const china6IR = span.traceChildSync('build RuleIR', () => new RuleSet().addCidr6(cidr6).compile(), SpanCategory.Compute);

  return Promise.all([
    out('ip/china_ip', { preset: 'ipcidr' }).write(china4IR, {
      title: 'Sukka\'s Ruleset - Mainland China IPv4 CIDR',
      description,
      dataSources: ['https://chnroutes2.cdn.skk.moe/chnroutes.txt']
    }),
    out('ip/china_ip_ipv6', { preset: 'ipcidr' }).write(china6IR, {
      title: 'Sukka\'s Ruleset - Mainland China IPv6 CIDR',
      description,
      dataSources: ['https://github.com/gaoyifan/china-operator-ip']
    })
  ]);
});
