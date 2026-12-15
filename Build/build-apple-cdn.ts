import { parseFelixDnsmasqFromResp } from './lib/parse-dnsmasq';
import { SpanCategory, task } from './trace';
import { SHARED_DESCRIPTION } from './constants/description';
import { RuleBuilder } from 'split-tunnel/ir';
import { writeDomainset } from './lib/rules/output';
import { $$fetch } from './lib/fetch-retry';

const getAppleCdnDomainsPromise = $$fetch('https://raw.githubusercontent.com/felixonmars/dnsmasq-china-list/master/apple.china.conf').then(parseFelixDnsmasqFromResp);

export const buildAppleCdn = task(require.main === module, __filename)(async (span) => {
  const res: string[] = await span.traceChildPromise('get apple cdn domains', getAppleCdnDomainsPromise, SpanCategory.Network);

  const builder = new RuleBuilder()
    .bulkAddDomainSuffix(res)
    .whitelistDomain('.apps.apple.com')
    .whitelistDomain('.push.apple.com');

  return writeDomainset(span, 'apple_cdn', builder, {
    title: 'Sukka\'s Ruleset - Apple CDN',
    description: [
      ...SHARED_DESCRIPTION,
      '',
      'This file contains Apple\'s domains using their China mainland CDN servers.',
      '',
      'Data from:',
      ' - https://github.com/felixonmars/dnsmasq-china-list'
    ]
  });
});
