import { parseFelixDnsmasqFromResp } from './lib/parse-dnsmasq';
import { SpanCategory, task } from './trace';
import { SHARED_DESCRIPTION } from './constants/description';
import { RuleSet } from 'split-tunnel';
import { output } from './lib/rules/output';
import { $$fetch } from './lib/fetch-retry';

const getAppleCdnDomainsPromise = $$fetch('https://raw.githubusercontent.com/felixonmars/dnsmasq-china-list/master/apple.china.conf').then(parseFelixDnsmasqFromResp);

export const buildAppleCdn = task(require.main === module, __filename)(async (span) => {
  const res: string[] = await span.traceChildPromise('get apple cdn domains', getAppleCdnDomainsPromise, SpanCategory.Network);

  const out = output(span);
  const ir = span.traceChildSync('build RuleIR', () => new RuleSet()
    .addDomainSuffix(res)
    .compile({
      exclude: {
        domainSuffixes: ['apps.apple.com', 'push.apple.com']
      }
    }), SpanCategory.Compute);

  return out('domainset/apple_cdn').write(ir, {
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
