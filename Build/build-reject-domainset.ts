// @ts-check
import path from 'node:path';
import process from 'node:process';

import type { ProcessFilterRulesResult } from './lib/parse-filter/filters';

import { HOSTS, PREDEFINED_WHITELIST, DOMAIN_LISTS, HOSTS_EXTRA, DOMAIN_LISTS_EXTRA, PHISHING_HOSTS_EXTRA, PHISHING_DOMAIN_LISTS_EXTRA, BOGUS_NXDOMAIN_DNSMASQ, ENFORCED_BLACKLIST_FROM_WHITELIST } from './constants/reject-data-source';
import { readFileIntoProcessedArray } from './lib/fetch-text-by-line';
import { SpanCategory, task } from './trace';
// tldts-experimental is way faster than tldts, but very little bit inaccurate
// (since it is hashes based). But the result is still deterministic, which is
// enough when creating a simple stat of reject hosts.
import { SHARED_DESCRIPTION } from './constants/description';

import { addArrayElementsToSet } from 'foxts/add-array-elements-to-set';
import { RuleBuilder } from 'split-tunnel/ir';
import { ingestSurgeDomainset, ingestSurgeRuleset } from 'split-tunnel/ingest/surge';
import { OUTPUT_INTERNAL_DIR, SOURCE_DIR } from './constants/dir';
import { getBuildWorkerFarm } from './lib/build-worker-farm';
import { writeAdGuardHome, writeDomainset, writeRuleset } from './lib/rules/output';
import { fetchAssets } from './lib/fetch-assets';
import { AUGUST_ASN, HUIZE_ASN } from '../Source/ip/badboy_asn';

const readLocalRejectDomainsetPromise = readFileIntoProcessedArray(path.join(SOURCE_DIR, 'domainset/reject.conf'));
const readLocalRejectExtraDomainsetPromise = readFileIntoProcessedArray(path.join(SOURCE_DIR, 'domainset/reject_extra.conf'));
const readLocalRejectRulesetPromise = readFileIntoProcessedArray(path.join(SOURCE_DIR, 'non_ip/reject.conf'));
const readLocalRejectIpListPromise = readFileIntoProcessedArray(path.resolve(SOURCE_DIR, 'ip/reject.conf'));

export const buildRejectDomainSet = task(require.main === module, __filename)(async (span) => {
  // Downloading + parsing the remote sources is ~1s of CPU that used to sit on the
  // main thread's critical path; the parsed arrays cross back in ~25ms (see
  // lib/worker-transfer.bench.ts). The farm is shared with the rest of the build
  // and ended by whoever booted it (index.ts, or process exit in standalone runs).
  const rejectWorker = getBuildWorkerFarm();
  const rejectDomainset = new RuleBuilder();
  const rejectDomainsetSources: string[] = [
    ...HOSTS.map(host => host[0]),
    ...DOMAIN_LISTS.map(domainList => domainList[0])
  ];

  const rejectExtraDomainset = new RuleBuilder();
  const rejectExtraDomainsetSources: string[] = [
    ...HOSTS_EXTRA.map(host => host[0]),
    ...DOMAIN_LISTS_EXTRA.map(domainList => domainList[0])
  ];

  const rejectPhisingDomainset = new RuleBuilder();
  const rejectPhisingDomainsetSources: string[] = [
    ...PHISHING_HOSTS_EXTRA.map(host => host[0]),
    ...PHISHING_DOMAIN_LISTS_EXTRA.map(domainList => domainList[0])
  ];

  const rejectNonIpRuleset = new RuleBuilder();
  const rejectNonIpRulesetSources: string[] = [];

  const rejectIP = new RuleBuilder()
    .bulkAddIpAsn(AUGUST_ASN)
    .bulkAddIpAsn(HUIZE_ASN);
  const rejectIPSources: string[] = [
    'https://github.com/felixonmars/dnsmasq-china-list',
    'https://github.com/curbengh/botnet-filter'
  ];

  // Start reading local files needed for AdGuardHome early so they overlap with remote fetches
  const readLocalRejectDropPromise = readFileIntoProcessedArray(path.join(SOURCE_DIR, 'non_ip/reject-drop.conf'));
  const readLocalRejectNoDropPromise = readFileIntoProcessedArray(path.join(SOURCE_DIR, 'non_ip/reject-no-drop.conf'));
  const readLocalMyRejectPromise = readFileIntoProcessedArray(path.join(SOURCE_DIR, 'non_ip/my_reject.conf'));

  /** Whitelists */
  const filterRuleWhitelistDomainSets = new Set(PREDEFINED_WHITELIST);
  const filterRuleWhiteKeywords = new Set<string>();

  const mergeAdGuardFilter = (
    domainsetBuilder: RuleBuilder,
    domainsetSources: string[],
    {
      filterRulesUrl,
      whiteDomains, whiteDomainSuffixes,
      blackDomains, blackDomainSuffixes,
      blackIPs, blackWildcard,
      whiteKeyword, blackKeyword
    }: ProcessFilterRulesResult
  ) => {
    addArrayElementsToSet(filterRuleWhitelistDomainSets, whiteDomains);
    addArrayElementsToSet(filterRuleWhitelistDomainSets, whiteDomainSuffixes, suffix => '.' + suffix);

    addArrayElementsToSet(filterRuleWhiteKeywords, whiteKeyword);

    domainsetBuilder.bulkAddDomain(blackDomains);
    domainsetBuilder.bulkAddDomainSuffix(blackDomainSuffixes);

    domainsetBuilder.bulkAddDomainKeyword(blackKeyword);

    domainsetSources.push(filterRulesUrl);

    rejectNonIpRuleset.bulkAddDomainWildcard(blackWildcard);
    rejectNonIpRulesetSources.push(filterRulesUrl);

    rejectIP.bulkAddCidr(blackIPs, false);
    rejectIPSources.push(filterRulesUrl);
  };

  const mergeAdGuardWhitelistFilter = ({ whiteDomains, whiteDomainSuffixes, blackDomains, blackDomainSuffixes, whiteKeyword, blackKeyword }: ProcessFilterRulesResult) => {
    addArrayElementsToSet(filterRuleWhitelistDomainSets, whiteDomains);
    addArrayElementsToSet(filterRuleWhitelistDomainSets, whiteDomainSuffixes, suffix => '.' + suffix);
    addArrayElementsToSet(filterRuleWhitelistDomainSets, blackDomains);
    addArrayElementsToSet(filterRuleWhitelistDomainSets, blackDomainSuffixes, suffix => '.' + suffix);
    addArrayElementsToSet(filterRuleWhiteKeywords, whiteKeyword);
    addArrayElementsToSet(filterRuleWhiteKeywords, blackKeyword);
  };

  const foundDebugDomain = await span
    .traceChild('download and process hosts / adblock filter rules')
    .traceAsyncFn(async (childSpan) => {
      const [
        sources,
        phishingDomains,
        localRejectRuleset,
        localRejectDomainset,
        localRejectExtraDomainset,
        localRejectIpList
      ] = await Promise.all([
        childSpan.traceWorkerChild('get reject sources', rawSpan => rejectWorker.getRejectSources(rawSpan)),
        childSpan.traceWorkerChild('get phishing domains', rawSpan => rejectWorker.getPhishingDomains(rawSpan)),
        readLocalRejectRulesetPromise,
        readLocalRejectDomainsetPromise,
        readLocalRejectExtraDomainsetPromise,
        readLocalRejectIpListPromise,

        childSpan.traceChildAsync(
          'get bogus nxdomain ips',
          () => fetchAssets(...BOGUS_NXDOMAIN_DNSMASQ, true, false).then(arr => {
            for (let i = 0, len = arr.length; i < len; i++) {
              const line = arr[i];
              if (line.startsWith('bogus-nxdomain=')) {
                rejectIP.addCidr(
                  line.slice(15).trim(),
                  false // bogus nxdomain needs to be blocked even after resolved
                );
              }
            }
            // return arr;
          }),
          SpanCategory.Network
        )
      ]);

      // Everything below is trie / set insertion on the main thread -- the part
      // that can not move, since the tries live here.
      childSpan.traceChildSync('merge reject sources', () => {
        // Collect DOMAIN, DOMAIN-SUFFIX, and DOMAIN-KEYWORD from non_ip/reject.conf for deduplication
        // DOMAIN-WILDCARD is not really useful for deduplication, it is only included in AdGuardHome output
        // It is faster to add base than add others first then whitelist
        ingestSurgeRuleset(rejectDomainset, localRejectRuleset);
        ingestSurgeRuleset(rejectExtraDomainset, localRejectRuleset);
        ingestSurgeRuleset(rejectPhisingDomainset, localRejectRuleset);

        ingestSurgeRuleset(rejectNonIpRuleset, localRejectRuleset);

        ingestSurgeDomainset(rejectDomainset, localRejectDomainset);
        ingestSurgeDomainset(rejectExtraDomainset, localRejectDomainset);
        ingestSurgeDomainset(rejectPhisingDomainset, localRejectDomainset);

        ingestSurgeDomainset(rejectExtraDomainset, localRejectExtraDomainset);

        ingestSurgeRuleset(rejectIP, localRejectIpList);

        ingestSurgeDomainset(rejectPhisingDomainset, phishingDomains);

        for (let i = 0, len = sources.hosts.length; i < len; i++) {
          ingestSurgeDomainset(rejectDomainset, sources.hosts[i]);
        }
        for (let i = 0, len = sources.domainLists.length; i < len; i++) {
          ingestSurgeDomainset(rejectDomainset, sources.domainLists[i]);
        }
        for (let i = 0, len = sources.hostsExtra.length; i < len; i++) {
          ingestSurgeDomainset(rejectExtraDomainset, sources.hostsExtra[i]);
        }
        for (let i = 0, len = sources.domainListsExtra.length; i < len; i++) {
          ingestSurgeDomainset(rejectExtraDomainset, sources.domainListsExtra[i]);
        }

        for (let i = 0, len = sources.adguardFilters.length; i < len; i++) {
          mergeAdGuardFilter(rejectDomainset, rejectDomainsetSources, sources.adguardFilters[i]);
        }
        for (let i = 0, len = sources.adguardFiltersExtra.length; i < len; i++) {
          mergeAdGuardFilter(rejectExtraDomainset, rejectExtraDomainsetSources, sources.adguardFiltersExtra[i]);
        }
        for (let i = 0, len = sources.adguardFiltersWhitelist.length; i < len; i++) {
          mergeAdGuardWhitelistFilter(sources.adguardFiltersWhitelist[i]);
        }
      }, SpanCategory.Compute);

      return sources.foundDebugDomain;
    });

  if (foundDebugDomain) {
    // eslint-disable-next-line sukka/unicorn/no-process-exit -- cli App
    process.exit(1);
  }

  ENFORCED_BLACKLIST_FROM_WHITELIST.forEach(domain => {
    filterRuleWhitelistDomainSets.delete(domain);
  });

  // whitelist
  span.traceChild('whitelist', SpanCategory.Compute).traceSyncFn(() => {
    for (const domain of filterRuleWhitelistDomainSets) {
      rejectDomainset.whitelistDomain(domain);
      rejectExtraDomainset.whitelistDomain(domain);
      rejectPhisingDomainset.whitelistDomain(domain);

      // DON'T Whitelist reject non_ip ruleset, we are force blocking thingshere
      // rejectNonIpRuleset.whitelistDomain(domain);
    }

    // we use "whitelistKeyword" method, this will be used to create kwfilter internally
    for (const keyword of filterRuleWhiteKeywords) {
      rejectDomainset.whitelistKeyword(keyword);
      rejectExtraDomainset.whitelistKeyword(keyword);
      rejectPhisingDomainset.whitelistKeyword(keyword);
      rejectNonIpRuleset.whitelistKeyword(keyword);
    }

    // Deduplicate reject_extra and reject_phishing from the base reject domainset
    rejectDomainset.domainTrie.dump((domain, includeSubdomain) => {
      const arg = includeSubdomain ? '.' + domain : domain;
      rejectExtraDomainset.whitelistDomain(arg);
      rejectPhisingDomainset.whitelistDomain(arg);

      // e.g. .data.microsort.com can strip waston*.event.data.microsort.com
      // rejectNonIpRuleset.wildcardTrie.whitelist(arg);
    });
  });

  // reject-adguardhome starts from the (whitelisted) reject trie and adds to it.
  // Cloning (~25ms for ~135k entries) instead of sharing the trie lets its write
  // run alongside the others instead of waiting for the reject write to finish
  // first (~0.4s serial on CI).
  const rejectAdGuardHome = new RuleBuilder();
  rejectAdGuardHome.domainTrie = span.traceChildSync(
    'clone reject trie for adguardhome',
    () => rejectDomainset.domainTrie.clone(),
    SpanCategory.Compute
  );

  const [
    localRejectRuleset,
    localRejectDrop,
    localRejectNoDrop,
    localRejectExtraDomainset,
    localMyReject
  ] = await Promise.all([
    readLocalRejectRulesetPromise,
    readLocalRejectDropPromise,
    readLocalRejectNoDropPromise,
    readLocalRejectExtraDomainsetPromise,
    readLocalMyRejectPromise
  ]);

  // ingestSurgeRuleset(rejectAdGuardHome, localMyReject);
  ingestSurgeRuleset(rejectAdGuardHome, localRejectRuleset);
  ingestSurgeRuleset(rejectAdGuardHome, localRejectDrop);
  ingestSurgeRuleset(rejectAdGuardHome, localRejectNoDrop);
  ingestSurgeDomainset(rejectAdGuardHome, localRejectExtraDomainset);

  await Promise.all([
    writeAdGuardHome(span, 'reject-adguardhome', OUTPUT_INTERNAL_DIR, rejectAdGuardHome, {
      title: 'Sukka\'s Ruleset - AdGuardHome Blocklist',
      description: [
        'The AdGuardHome ruleset supports AD blocking, tracking protection, privacy protection, anti-mining'
      ]
    }),
    writeDomainset(span, 'reject_phishing', rejectPhisingDomainset, {
      title: 'Sukka\'s Ruleset - Reject Phishing',
      description: [
        ...SHARED_DESCRIPTION,
        '',
        'The domainset is specifically designed for anti-phishing'
      ],
      dataSources: rejectPhisingDomainsetSources
    }),
    writeDomainset(span, 'reject', rejectDomainset, {
      title: 'Sukka\'s Ruleset - Reject Base',
      description: [
        ...SHARED_DESCRIPTION,
        '',
        'The domainset supports AD blocking, tracking protection, privacy protection, anti-mining'
      ],
      dataSources: rejectDomainsetSources
    }),
    writeDomainset(span, 'reject_extra', rejectExtraDomainset, {
      title: 'Sukka\'s Ruleset - Reject Extra',
      description: [
        ...SHARED_DESCRIPTION,
        '',
        'The domainset supports AD blocking, tracking protection, privacy protection, anti-mining'
      ],
      dataSources: rejectExtraDomainsetSources
    }),
    // below the offload threshold: written inline, never touch the farm
    writeRuleset(span, 'reject', 'ip', rejectIP, {
      title: 'Sukka\'s Ruleset - Anti Bogus Domain',
      description: [
        ...SHARED_DESCRIPTION,
        '',
        'This file contains known addresses that are hijacking NXDOMAIN results returned by DNS servers, and botnet controller IPs.'
      ],
      dataSources: rejectIPSources
    }),
    writeRuleset(span, 'reject', 'non_ip', rejectNonIpRuleset, {
      title: 'Sukka\'s Ruleset - Reject Non-IP',
      description: [
        ...SHARED_DESCRIPTION,
        '',
        'The ruleset supports AD blocking, tracking protection, privacy protection, anti-phishing, anti-mining',
        '',
        'The file contains wildcard domains from data source mentioned in /domainset/reject file'
      ],
      dataSources: rejectNonIpRulesetSources
    })
  ]);

  const myRejectAdGuardHome = new RuleBuilder();
  ingestSurgeRuleset(myRejectAdGuardHome, localMyReject);

  await writeAdGuardHome(span, 'my-reject-adguardhome', OUTPUT_INTERNAL_DIR, myRejectAdGuardHome, {
    title: 'Sukka\'s Ruleset - AdGuardHome Blocklist for Myself (Sukka)',
    description: []
  });
});
