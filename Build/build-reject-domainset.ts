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

import { RuleSet } from 'split-tunnel';
import { surgeDomainset, surgeRuleset } from './lib/ingest-surge';

import { OUTPUT_INTERNAL_DIR, SOURCE_DIR } from './constants/dir';
import { getBuildWorkerFarm } from './lib/build-worker-farm';
import { output, writeAdGuardHome } from './lib/rules/output';
import { fetchAssets } from './lib/fetch-assets';
import { AUGUST_ASN, HUIZE_ASN } from '../Source/ip/badboy_asn';
import { getClickaduDgaDomains } from './lib/clickadu-dga';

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
  const rejectDomainset = new RuleSet();
  const rejectDomainsetSources: string[] = [
    ...HOSTS.map(host => host[0]),
    ...DOMAIN_LISTS.map(domainList => domainList[0])
  ];

  const rejectExtraDomainset = new RuleSet();
  const rejectExtraDomainsetSources: string[] = [
    ...HOSTS_EXTRA.map(host => host[0]),
    ...DOMAIN_LISTS_EXTRA.map(domainList => domainList[0])
  ];

  const rejectPhisingDomainset = new RuleSet();
  const rejectPhisingDomainsetSources: string[] = [
    ...PHISHING_HOSTS_EXTRA.map(host => host[0]),
    ...PHISHING_DOMAIN_LISTS_EXTRA.map(domainList => domainList[0])
  ];

  const rejectNonIpRuleset = new RuleSet();
  const rejectNonIpRulesetSources: string[] = [];

  const rejectIP = new RuleSet()
    .addIpAsn(AUGUST_ASN)
    .addIpAsn(HUIZE_ASN);
  const rejectIPSources: string[] = [
    'https://github.com/felixonmars/dnsmasq-china-list',
    'https://github.com/curbengh/botnet-filter'
  ];

  // Start reading local files needed for AdGuardHome early so they overlap with remote fetches
  const readLocalRejectDropPromise = readFileIntoProcessedArray(path.join(SOURCE_DIR, 'non_ip/reject-drop.conf'));
  const readLocalRejectNoDropPromise = readFileIntoProcessedArray(path.join(SOURCE_DIR, 'non_ip/reject-no-drop.conf'));
  const readLocalMyRejectPromise = readFileIntoProcessedArray(path.join(SOURCE_DIR, 'non_ip/my_reject.conf'));

  /** Whitelists */
  const filterRuleWhitelistDomains = new Set<string>();
  const filterRuleWhitelistDomainSuffixes = new Set<string>();
  const filterRuleWhiteKeywords = new Set<string>();

  for (let i = 0, len = PREDEFINED_WHITELIST.length; i < len; i++) {
    const entry = PREDEFINED_WHITELIST[i];
    if (entry.charCodeAt(0) === 46 /* '.' */) {
      filterRuleWhitelistDomainSuffixes.add(entry.slice(1));
    } else {
      filterRuleWhitelistDomains.add(entry);
    }
  }

  const mergeAdGuardFilter = (
    domainsetCollector: RuleSet,
    domainsetSources: string[],
    {
      filterRulesUrl,
      whiteDomains, whiteDomainSuffixes,
      blackDomains, blackDomainSuffixes,
      blackIPs, blackWildcard,
      whiteKeyword, blackKeyword
    }: ProcessFilterRulesResult
  ) => {
    addArrayElementsToSet(filterRuleWhitelistDomains, whiteDomains);
    addArrayElementsToSet(filterRuleWhitelistDomainSuffixes, whiteDomainSuffixes);

    addArrayElementsToSet(filterRuleWhiteKeywords, whiteKeyword);

    domainsetCollector
      .addDomain(blackDomains)
      .addDomainSuffix(blackDomainSuffixes)
      .addDomainKeyword(blackKeyword);

    domainsetSources.push(filterRulesUrl);

    rejectNonIpRuleset.addDomainWildcard(blackWildcard);
    rejectNonIpRulesetSources.push(filterRulesUrl);

    rejectIP.addCidr(blackIPs);
    rejectIPSources.push(filterRulesUrl);
  };

  const mergeAdGuardWhitelistFilter = ({ whiteDomains, whiteDomainSuffixes, blackDomains, blackDomainSuffixes, whiteKeyword, blackKeyword }: ProcessFilterRulesResult) => {
    addArrayElementsToSet(filterRuleWhitelistDomains, whiteDomains);
    addArrayElementsToSet(filterRuleWhitelistDomainSuffixes, whiteDomainSuffixes);
    addArrayElementsToSet(filterRuleWhitelistDomains, blackDomains);
    addArrayElementsToSet(filterRuleWhitelistDomainSuffixes, blackDomainSuffixes);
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
                // bogus nxdomain needs to be blocked even after resolved
                rejectIP.addCidr(line.slice(15).trim());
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
        const localRules = surgeRuleset(localRejectRuleset);
        const localDomains = surgeDomainset(localRejectDomainset);

        rejectDomainset.ingest(localRules).ingest(localDomains);
        // 覆盖构建间隔、客户端更新间隔及延迟余量。
        const now = Date.now();
        rejectDomainset.addDomain(getClickaduDgaDomains(now, now + 48 * 60 * 60 * 1000));
        rejectExtraDomainset
          .ingest(localRules)
          .ingest(localDomains)
          .ingest(surgeDomainset(localRejectExtraDomainset));
        rejectPhisingDomainset
          .ingest(localRules)
          .ingest(localDomains)
          .ingest(surgeDomainset(phishingDomains));

        rejectNonIpRuleset.ingest(localRules);

        rejectIP.ingest(surgeRuleset(localRejectIpList));

        for (let i = 0, len = sources.hosts.length; i < len; i++) {
          rejectDomainset.ingest(surgeDomainset(sources.hosts[i]));
        }
        for (let i = 0, len = sources.domainLists.length; i < len; i++) {
          rejectDomainset.ingest(surgeDomainset(sources.domainLists[i]));
        }
        for (let i = 0, len = sources.hostsExtra.length; i < len; i++) {
          rejectExtraDomainset.ingest(surgeDomainset(sources.hostsExtra[i]));
        }
        for (let i = 0, len = sources.domainListsExtra.length; i < len; i++) {
          rejectExtraDomainset.ingest(surgeDomainset(sources.domainListsExtra[i]));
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

  for (let i = 0, len = ENFORCED_BLACKLIST_FROM_WHITELIST.length; i < len; i++) {
    const entry = ENFORCED_BLACKLIST_FROM_WHITELIST[i];
    if (entry.charCodeAt(0) === 46 /* '.' */) {
      filterRuleWhitelistDomainSuffixes.delete(entry.slice(1));
    } else {
      filterRuleWhitelistDomains.delete(entry);
    }
  }

  const whitelist = {
    domains: filterRuleWhitelistDomains,
    domainSuffixes: filterRuleWhitelistDomainSuffixes,
    domainKeywords: filterRuleWhiteKeywords
  };

  const [nonIpIR, baseIR, extraIR, phishingIR, rejectIpIR] = span.traceChildSync(
    'compile reject rulesets',
    (compileSpan) => {
      // DON'T Whitelist reject non_ip ruleset domains, we are force blocking things here
      const compiledNonIp = compileSpan.traceChildSync('build RuleIR', () => rejectNonIpRuleset.compile({
        exclude: { domainKeywords: filterRuleWhiteKeywords }
      }), SpanCategory.Compute);
      const companion = { domainKeywords: compiledNonIp.domainKeywords };
      const compiledBase = compileSpan.traceChildSync('build RuleIR', () => rejectDomainset.compile({
        exclude: whitelist,
        coveredBy: [companion]
      }), SpanCategory.Compute);
      const baseDomains = {
        domains: compiledBase.domains,
        domainSuffixes: compiledBase.domainSuffixes
      };
      const compiledExtra = compileSpan.traceChildSync('build RuleIR', () => rejectExtraDomainset.compile({
        exclude: whitelist,
        coveredBy: [baseDomains, companion]
      }), SpanCategory.Compute);
      const compiledPhishing = compileSpan.traceChildSync('build RuleIR', () => rejectPhisingDomainset.compile({
        exclude: whitelist,
        coveredBy: [baseDomains, companion]
      }), SpanCategory.Compute);
      const compiledIp = compileSpan.traceChildSync('build RuleIR', () => rejectIP.compile(), SpanCategory.Compute);
      return [compiledNonIp, compiledBase, compiledExtra, compiledPhishing, compiledIp] as const;
    },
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

  const adGuardIR = span.traceChildSync(
    'derive adguardhome ruleset',
    (deriveSpan) => {
      const adGuardRules = RuleSet.from(baseIR)
        .ingest(surgeRuleset(localRejectRuleset))
        .ingest(surgeRuleset(localRejectDrop))
        .ingest(surgeRuleset(localRejectNoDrop))
        .ingest(surgeDomainset(localRejectExtraDomainset));
      return deriveSpan.traceChildSync('build RuleIR', () => adGuardRules.compile({
        exclude: { domainKeywords: filterRuleWhiteKeywords }
      }), SpanCategory.Compute);
    },
    SpanCategory.Compute
  );

  const out = output(span);

  await Promise.all([
    writeAdGuardHome(span, 'reject-adguardhome', OUTPUT_INTERNAL_DIR, adGuardIR, {
      title: 'Sukka\'s Ruleset - AdGuardHome Blocklist',
      description: [
        'The AdGuardHome ruleset supports AD blocking, tracking protection, privacy protection, anti-mining'
      ]
    }),
    out('domainset/reject_phishing').write(phishingIR, {
      title: 'Sukka\'s Ruleset - Reject Phishing',
      description: [
        ...SHARED_DESCRIPTION,
        '',
        'The domainset is specifically designed for anti-phishing'
      ],
      dataSources: rejectPhisingDomainsetSources
    }),
    out('domainset/reject').write(baseIR, {
      title: 'Sukka\'s Ruleset - Reject Base',
      description: [
        ...SHARED_DESCRIPTION,
        '',
        'The domainset supports AD blocking, tracking protection, privacy protection, anti-mining'
      ],
      dataSources: rejectDomainsetSources
    }),
    out('domainset/reject_extra').write(extraIR, {
      title: 'Sukka\'s Ruleset - Reject Extra',
      description: [
        ...SHARED_DESCRIPTION,
        '',
        'The domainset supports AD blocking, tracking protection, privacy protection, anti-mining'
      ],
      dataSources: rejectExtraDomainsetSources
    }),
    out('ip/reject').write(rejectIpIR, {
      title: 'Sukka\'s Ruleset - Anti Bogus Domain',
      description: [
        ...SHARED_DESCRIPTION,
        '',
        'This file contains known addresses that are hijacking NXDOMAIN results returned by DNS servers, and botnet controller IPs.'
      ],
      dataSources: rejectIPSources
    }),
    out('non_ip/reject').write(nonIpIR, {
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

  const myRejectIR = span.traceChildSync('build RuleIR', () => new RuleSet().ingest(surgeRuleset(localMyReject)).compile(), SpanCategory.Compute);

  await writeAdGuardHome(span, 'my-reject-adguardhome', OUTPUT_INTERNAL_DIR, myRejectIR, {
    title: 'Sukka\'s Ruleset - AdGuardHome Blocklist for Myself (Sukka)',
    description: []
  });
});
