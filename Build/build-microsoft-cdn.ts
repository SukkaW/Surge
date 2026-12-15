import { SpanCategory, task } from './trace';
import { SHARED_DESCRIPTION } from './constants/description';
import { RuleBuilder } from 'split-tunnel/ir';
import { ingestSurgeRuleset } from 'split-tunnel/ingest/surge';
import { writeRuleset } from './lib/rules/output';
import { RULES, PROBE_DOMAINS, DOMAINS, DOMAIN_SUFFIXES, BLACKLIST } from './constants/microsoft-cdn';
import { HostnameSmolTrie } from 'hntrie/smol';
import { fetchRemoteTextByLine } from './lib/fetch-text-by-line';
import { appendArrayInPlace } from 'foxts/append-array-in-place';
import { extractDomainsFromFelixDnsmasq } from './lib/parse-dnsmasq';

export const buildMicrosoftCdn = task(require.main === module, __filename)(async (span) => {
  const [domains, domainSuffixes] = await span.traceChild('get microsoft cdn domains', SpanCategory.Network).traceAsyncFn(async () => {
    const trie = new HostnameSmolTrie();

    for await (const line of await fetchRemoteTextByLine('https://raw.githubusercontent.com/felixonmars/dnsmasq-china-list/master/accelerated-domains.china.conf')) {
      const domain = extractDomainsFromFelixDnsmasq(line);
      if (domain) {
        trie.add(domain);
      }
    }

    // remove blacklist domain from trie, to prevent them from being included in the later dump
    BLACKLIST.forEach(black => trie.whitelist(black));

    const domains: string[] = DOMAINS;
    const domainSuffixes = appendArrayInPlace(PROBE_DOMAINS.flatMap(domain => trie.find(domain)), DOMAIN_SUFFIXES);

    return [domains, domainSuffixes] as [string[], string[]];
  });

  const builder = new RuleBuilder();
  ingestSurgeRuleset(builder, RULES);
  builder
    .bulkAddDomain(domains)
    .bulkAddDomainSuffix(domainSuffixes);

  return writeRuleset(span, 'microsoft_cdn', 'non_ip', builder, {
    title: 'Sukka\'s Ruleset - Microsoft CDN',
    description: [
      ...SHARED_DESCRIPTION,
      '',
      'This file contains Microsoft\'s domains using their China mainland CDN servers.'
    ],
    dataSources: ['https://github.com/felixonmars/dnsmasq-china-list']
  });
});
