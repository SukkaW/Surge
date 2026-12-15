// @ts-check
import path from 'node:path';
import { DOMESTICS, DOH_BOOTSTRAP, AdGuardHomeDNSMapping } from '../Source/non_ip/domestic';
import { DIRECTS, HOSTS, LAN } from '../Source/non_ip/direct';
import type { DNSMapping } from '../Source/non_ip/direct';
import { fetchRemoteTextLines, readFileIntoProcessedArray } from './lib/fetch-text-by-line';
import { compareAndWriteFile } from './lib/create-file';
import { SpanCategory, task } from './trace';
import type { Span } from './trace';
import { SHARED_DESCRIPTION } from './constants/description';
import { once } from 'foxts/once';
import * as yaml from 'yaml';
import { appendArrayInPlace } from 'foxts/append-array-in-place';
import { RuleBuilder } from 'split-tunnel/ir';
import { ingestSurgeRuleset } from 'split-tunnel/ingest/surge';
import { ClashClassicRuleSetWriter } from 'split-tunnel/writer/clash';
import { SurgeRuleSetWriter } from 'split-tunnel/writer/surge';
import { OUTPUT_INTERNAL_DIR, OUTPUT_MODULES_DIR, OUTPUT_MODULES_RULES_DIR, SOURCE_DIR } from './constants/dir';
import { seedMarker, writeRuleset, writeTargets } from './lib/rules/output';
import { $$fetch } from './lib/fetch-retry';

export function createGetDnsMappingRule(allowWildcard: boolean) {
  const hasWildcard = (domain: string) => {
    if (domain.includes('*') || domain.includes('?')) {
      if (!allowWildcard) {
        throw new TypeError(`Wildcard domain is not supported: ${domain}`);
      }
      return true;
    }

    return false;
  };

  return (domain: string): string[] => {
    const results: string[] = [];
    if (domain[0] === '$') {
      const d = domain.slice(1);
      if (hasWildcard(domain)) {
        results.push(`DOMAIN-WILDCARD,${d}`);
      } else {
        results.push(`DOMAIN,${d}`);
      }
    } else if (domain[0] === '+') {
      const d = domain.slice(1);
      if (hasWildcard(domain)) {
        results.push(`DOMAIN-WILDCARD,*.${d}`);
      } else {
        results.push(`DOMAIN-SUFFIX,${d}`);
      }
    } else if (hasWildcard(domain)) {
      results.push(`DOMAIN-WILDCARD,${domain}`, `DOMAIN-WILDCARD,*.${domain}`);
    } else {
      results.push(`DOMAIN-SUFFIX,${domain}`);
    }

    return results;
  };
}

export const getDomesticCdnDomainsRulesetPromise = once(() => readFileIntoProcessedArray(path.join(SOURCE_DIR, 'non_ip/domestic_cdn.conf')));

export const getDomesticAndDirectDomainsRulesetPromise = once(async () => {
  const domestics = await readFileIntoProcessedArray(path.join(SOURCE_DIR, 'non_ip/domestic.conf'));
  const directs = await readFileIntoProcessedArray(path.resolve(SOURCE_DIR, 'non_ip/direct.conf'));
  const lans: string[] = [];

  const getDnsMappingRuleWithWildcard = createGetDnsMappingRule(true);

  [DOH_BOOTSTRAP, DOMESTICS].forEach((item) => {
    Object.values(item).forEach(({ domains }) => {
      appendArrayInPlace(domestics, domains.flatMap(getDnsMappingRuleWithWildcard));
    });
  });

  // Keep legacy subscriptions inclusive of the CDN exceptions.
  appendArrayInPlace(domestics, await getDomesticCdnDomainsRulesetPromise());

  Object.values(DIRECTS).forEach(({ domains }) => {
    appendArrayInPlace(directs, domains.flatMap(getDnsMappingRuleWithWildcard));
  });

  Object.values(LAN).forEach(({ domains }) => {
    appendArrayInPlace(directs, domains.flatMap(getDnsMappingRuleWithWildcard));
    // backward compatible, add lan.conf
    appendArrayInPlace(lans, domains.flatMap(getDnsMappingRuleWithWildcard));
  });

  return [domestics, directs, lans] as const;
});

export const buildDomesticRuleset = task(require.main === module, __filename)(async (span) => {
  const [domestics, directs, lans] = await getDomesticAndDirectDomainsRulesetPromise();
  const domesticCdn = await getDomesticCdnDomainsRulesetPromise();

  const dataset: Array<[name: string, mapping: DNSMapping]> = ([DOH_BOOTSTRAP, DOMESTICS, DIRECTS, LAN, HOSTS] as const).flatMap(Object.entries);

  const domesticsBuilder = new RuleBuilder();
  ingestSurgeRuleset(domesticsBuilder, domestics);

  const domesticCdnBuilder = new RuleBuilder();
  ingestSurgeRuleset(domesticCdnBuilder, domesticCdn);

  const directsBuilder = new RuleBuilder();
  ingestSurgeRuleset(directsBuilder, directs);

  const lansBuilder = new RuleBuilder();
  ingestSurgeRuleset(lansBuilder, lans);

  return Promise.all([
    writeRuleset(span, 'domestic', 'non_ip', domesticsBuilder, {
      title: 'Sukka\'s Ruleset - Domestic Domains',
      description: [
        ...SHARED_DESCRIPTION,
        '',
        'This file contains known addresses that are avaliable in the Mainland China.'
      ]
    }),
    writeRuleset(span, 'domestic_cdn', 'non_ip', domesticCdnBuilder, {
      title: 'Sukka\'s Ruleset - Domestic CDN Domains',
      description: [
        ...SHARED_DESCRIPTION,
        '',
        'This file contains CDN domains of domestic services that have somewhat optimal performance both in China and abroad.',
        'All entries are included in the domestic ruleset as well.'
      ]
    }),
    writeRuleset(span, 'direct', 'non_ip', directsBuilder, {
      title: 'Sukka\'s Ruleset - Direct Rules',
      description: [
        ...SHARED_DESCRIPTION,
        '',
        'This file contains domains and process that should not be proxied.'
      ]
    }),
    writeRuleset(span, 'lan', 'non_ip', lansBuilder, {
      title: 'Sukka\'s Ruleset - LAN',
      description: [
        ...SHARED_DESCRIPTION,
        '',
        'This file includes rules for LAN DOMAIN and reserved TLDs.'
      ]
    }),

    buildLANCacheRuleset(span),
    ...dataset.map(([name, { ruleset, domains }]) => {
      if (!ruleset) {
        return;
      }

      const id = name.toLowerCase();
      const builder = new RuleBuilder();

      domains.forEach((domain) => {
        const isWildcard = domain.includes('*') || domain.includes('?');
        switch (domain[0]) {
          case '$': {
            const d = domain.slice(1);
            if (isWildcard) {
              builder.addDomainWildcard(d);
            } else {
              builder.addDomain(d);
            }
            break;
          }
          case '+': {
            const d = domain.slice(1);
            if (isWildcard) {
              builder.addDomainWildcard(`*.${d}`);
            } else {
              builder.addDomainSuffix(d);
            }
            break;
          }
          default:
            if (isWildcard) {
              builder.addDomainWildcard(domain);
              builder.addDomainWildcard(`*.${domain}`);
            } else {
              builder.addDomainSuffix(domain);
            }
            break;
        }
      });

      const ir = builder.toIR();

      return Promise.all([
        writeTargets(
          span,
          id,
          ir,
          [{
            writer: seedMarker(new SurgeRuleSetWriter()),
            filePath: path.join(OUTPUT_MODULES_RULES_DIR, 'sukka_local_dns_mapping', `${id}.conf`)
          }],
          {
            title: `Sukka's Ruleset - Local DNS Mapping (${name})`,
            description: [
              ...SHARED_DESCRIPTION,
              '',
              'This is an internal rule that is only referenced by sukka_local_dns_mapping.sgmodule',
              'Do not use this file in your Rule section, all entries are included in non_ip/domestic.conf already.'
            ]
          }
        ),
        writeTargets(
          span,
          id,
          ir,
          [{
            writer: seedMarker(new ClashClassicRuleSetWriter()),
            filePath: path.join(OUTPUT_INTERNAL_DIR, 'mihomo_nameserver_policy', `${id}.txt`)
          }],
          {
            title: `Sukka's Ruleset - Local DNS Mapping for Mihomo NameServer Policy (${name})`,
            description: [
              ...SHARED_DESCRIPTION,
              '',
              'This ruleset is only used for mihomo\'s nameserver-policy feature, which',
              'is similar to the RULE-SET referenced by sukka_local_dns_mapping.sgmodule.',
              'Do not use this file in your Rule section, all entries are included in non_ip/domestic.conf already.'
            ]
          }
        )
      ]);
    }),

    compareAndWriteFile(
      span,
      [
        '#!name=[Sukka] Local DNS Mapping',
        `#!desc=Last Updated: ${new Date().toISOString()}`,
        '',
        '[Host]',
        ...Object.entries(
          // I use an object to deduplicate the domains
          // Otherwise I could just construct an array directly
          dataset.reduce<Record<string, string>>((acc, cur) => {
            const ruleset_name = cur[0].toLowerCase();
            const { domains, dns, hosts, ruleset } = cur[1];

            if (dns == null) {
              return acc;
            }

            Object.entries(hosts).forEach(([dns, ips]) => {
              acc[dns] ||= ips.join(', ');
            });

            if (ruleset) {
              acc[`RULE-SET:https://ruleset.skk.moe/Modules/Rules/sukka_local_dns_mapping/${ruleset_name}.conf`] ||= `server:${dns}`;
            } else {
              domains.forEach((domain) => {
                switch (domain[0]) {
                  case '$':
                    acc[domain.slice(1)] ||= `server:${dns}`;
                    break;
                  case '+':
                    acc[`*.${domain.slice(1)}`] ||= `server:${dns}`;
                    break;
                  default:
                    acc[domain] ||= `server:${dns}`;
                    acc[`*.${domain}`] ||= `server:${dns}`;
                    break;
                }
              });
            }

            return acc;
          }, {})
        ).map(([dns, ips]) => `${dns} = ${ips}`)
      ],
      path.resolve(OUTPUT_MODULES_DIR, 'sukka_local_dns_mapping.sgmodule')
    ),
    compareAndWriteFile(
      span,
      yaml.stringify(
        dataset.reduce<{
          dns: { 'nameserver-policy': Record<string, string | string[]> },
          hosts: Record<string, string | string[]>,
          'rule-providers': Record<string, {
            type: 'http',
            path: `./sukkaw_ruleset/${string}`,
            url: string,
            behavior: 'classical',
            format: 'text',
            interval: number
          }>
        }>((acc, cur) => {
          const { domains, dns, ruleset, ...rest } = cur[1];

          if (ruleset) {
            const ruleset_name = cur[0].toLowerCase();
            const mihomo_ruleset_id = `mihomo_nameserver_policy_${ruleset_name}`;

            if (dns) {
              acc.dns['nameserver-policy'][`rule-set:${mihomo_ruleset_id}`] = dns;
            }

            acc['rule-providers'][mihomo_ruleset_id] = {
              type: 'http',
              path: `./sukkaw_ruleset/${mihomo_ruleset_id}.txt`,
              url: `https://ruleset.skk.moe/Internal/mihomo_nameserver_policy/${ruleset_name}.txt`,
              behavior: 'classical',
              format: 'text',
              interval: 43200
            };
          } else {
            domains.forEach((domain) => {
              switch (domain[0]) {
                case '$':
                  domain = domain.slice(1);
                  break;
                case '+':
                  domain = `*.${domain.slice(1)}`;
                  break;
                default:
                  domain = `+.${domain}`;
                  break;
              }

              if (dns) {
                acc.dns['nameserver-policy'][domain] = dns;
              }
            });
          }

          if ('hosts' in rest) {
            // eslint-disable-next-line guard-for-in -- known plain object
            for (const domain in rest.hosts) {
              const dest = rest.hosts[domain];

              if (domain in acc.hosts) {
                if (typeof acc.hosts[domain] === 'string') {
                  acc.hosts[domain] = [acc.hosts[domain]];
                }
                appendArrayInPlace(acc.hosts[domain], dest);
              } else if (dest.length === 1) {
                acc.hosts[domain] = dest[0];
              } else {
                acc.hosts[domain] = dest;
              }
            }
          }

          return acc;
        }, {
          dns: { 'nameserver-policy': {} },
          'rule-providers': {},
          hosts: {}
        }),
        { version: '1.1' }
      ).split('\n'),
      path.join(OUTPUT_INTERNAL_DIR, 'clash_nameserver_policy.yaml')
    ),
    compareAndWriteFile(
      span,
      [
        '# Local DNS Mapping for AdGuard Home',
        'https://doh.pub/dns-query',
        'https://dns.alidns.com/dns-query',
        '[//]udp://10.10.1.1:53',
        ...(([DOMESTICS, DIRECTS, LAN, HOSTS] as const).flatMap(Object.values) as DNSMapping[]).flatMap(({ domains, dns: _dns }) => domains.flatMap((domain) => {
          if (!_dns) {
            return [];
          }

          let dns;
          if (_dns in AdGuardHomeDNSMapping) {
            dns = AdGuardHomeDNSMapping[_dns as keyof typeof AdGuardHomeDNSMapping].join(' ');
          } else {
            console.warn(`Unknown DNS "${_dns}" not in AdGuardHomeDNSMapping`);
            dns = _dns;
          }

          // if (
          //   // AdGuard Home has built-in AS112 / private PTR handling
          //   domain.endsWith('.arpa')
          //   // Ignore simple hostname
          //   || !domain.includes('.')
          // ) {
          //   return [];
          // }
          if (domain[0] === '$' || domain[0] === '+') {
            return [
              `[/${domain.slice(1)}/]${dns}`
            ];
          }
          return [
            `[/${domain}/]${dns}`
          ];
        }))
      ],
      path.resolve(OUTPUT_INTERNAL_DIR, 'dns_mapping_adguardhome.conf')
    )
  ]);
});

async function buildLANCacheRuleset(span: Span) {
  const childSpan = span.traceChild('build LAN cache ruleset');

  const cacheDomainsData = await childSpan.traceChildAsync('fetch cache_domains.json', async () => (await $$fetch('https://cdn.jsdelivr.net/gh/uklans/cache-domains@master/cache_domains.json')).json(), SpanCategory.Network);
  if (!cacheDomainsData || typeof cacheDomainsData !== 'object' || !('cache_domains' in cacheDomainsData) || !Array.isArray(cacheDomainsData.cache_domains)) {
    throw new TypeError('Invalid cache domains data');
  }
  const allDomainFiles = cacheDomainsData.cache_domains.reduce<string[]>((acc, { domain_files }) => {
    if (Array.isArray(domain_files)) {
      appendArrayInPlace(acc, domain_files);
    }
    return acc;
  }, []);

  const allDomains = (
    await Promise.all(
      allDomainFiles.map(
        (file) => childSpan.traceChildAsync(
          'download ' + file,
          () => fetchRemoteTextLines('https://cdn.jsdelivr.net/gh/uklans/cache-domains@master/' + file, true),
          SpanCategory.Network
        )
      )
    )
  ).flat();

  const builder = new RuleBuilder();

  for (let i = 0, len = allDomains.length; i < len; i++) {
    const domain = allDomains[i];

    if (domain.includes('*')) {
      // If only *. prefix is used, we can convert it to DOMAIN-SUFFIX
      if (domain.startsWith('*.') && !domain.slice(2).includes('*')) {
        builder.addDomainSuffix(domain.slice(2));
        continue;
      }

      builder.addDomainWildcard(domain);
      continue;
    }

    builder.addDomain(domain);
  }

  const ir = builder.toIR();

  childSpan.stop();

  return Promise.all([
    writeTargets(
      span,
      'lancache',
      ir,
      [{
        writer: seedMarker(new SurgeRuleSetWriter()),
        filePath: path.join(OUTPUT_MODULES_RULES_DIR, 'sukka_local_dns_mapping', 'lancache.conf')
      }],
      {
        title: 'Sukka\'s Ruleset - Local DNS Mapping (lancache)',
        description: [
          ...SHARED_DESCRIPTION,
          '',
          'This is an internal rule that is only referenced by sukka_local_dns_mapping.sgmodule',
          'Do not use this file in your Rule section.'
        ]
      }
    ),
    writeTargets(
      span,
      'lancache',
      ir,
      [{
        writer: seedMarker(new ClashClassicRuleSetWriter()),
        filePath: path.join(OUTPUT_INTERNAL_DIR, 'mihomo_nameserver_policy', 'lancache.txt')
      }],
      {
        title: 'Sukka\'s Ruleset - Local DNS Mapping for Mihomo NameServer Policy (lancache)',
        description: [
          ...SHARED_DESCRIPTION,
          '',
          'This ruleset is only used for mihomo\'s nameserver-policy feature, which',
          'is similar to the RULE-SET referenced by sukka_local_dns_mapping.sgmodule.',
          'Do not use this file in your Rule section.'
        ]
      }
    )
  ]);
}
