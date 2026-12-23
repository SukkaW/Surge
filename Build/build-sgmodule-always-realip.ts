import path from 'node:path';
import { SpanCategory, task } from './trace';
import { compareAndWriteFile } from './lib/rules/output';
import { DIRECTS, getDNSMappingDomains, LAN } from '../Source/non_ip/direct';
import type { DNSMapping } from '../Source/non_ip/direct';
import { DOMESTICS, DOH_BOOTSTRAP } from '../Source/non_ip/domestic';
import * as yaml from 'yaml';
import { OUTPUT_INTERNAL_DIR, OUTPUT_MODULES_DIR } from './constants/dir';
import { appendArrayInPlace } from 'foxts/append-array-in-place';
import { RuleSet } from 'split-tunnel';
import { mihomo } from 'split-tunnel/mihomo';
import { surgeRuleset } from './lib/ingest-surge';
import { createGetDnsMappingRule } from './build-domestic-direct-lan-ruleset-dns-mapping-module';

const HOSTNAMES = [
  // Network Detection, Captive Portal
  'dns.msftncsi.com',
  // '*.msftconnecttest.com',
  // 'network-test.debian.org',
  // 'detectportal.firefox.com',
  // Handle SNAT conversation properly
  '*.srv.nintendo.net',
  '*.stun.playstation.net',
  'xbox.*.microsoft.com',
  '*.xboxlive.com',
  '*.turn.twilio.com',
  '*.stun.twilio.com',
  'stun.syncthing.net',
  'stun.*',
  // Steam LAN Cache
  //
  // Steam will DNS lookup this domain, trying to find Local LAN Cache server
  // If one is found, Steam client will try to connect with this IP with original CDN domain in
  // HTTP Host header, while in HTTP plain HTTP/1.1. It is up to the HTTP server to handle this.
  //
  // By having lancache.steamcontent.com in Real IP, we can avoid Steam client accidentally mistaking
  // the Fake IP as a local LAN cache. This also helps real LAN cache to work properly.
  'lancache.steamcontent.com'
  // 'controlplane.tailscale.com',
  // NTP
  // 'time.*.com', 'time.*.gov', 'time.*.edu.cn', 'time.*.apple.com', 'time?.*.com', 'ntp.*.com', 'ntp?.*.com', '*.time.edu.cn', '*.ntp.org.cn', '*.pool.ntp.org'
  // 'time*.cloud.tencent.com', 'ntp?.aliyun.com',
  // QQ Login
  // 'localhost.*.qq.com'
  // 'localhost.ptlogin2.qq.com
  // 'localhost.sec.qq.com',
  // 'localhost.work.weixin.qq.com'
];

export const buildAlwaysRealIPModule = task(require.main === module, __filename)(async (span) => {
  const surge: string[] = [];
  const clashFakeIpFilter = new RuleSet();

  // Intranet, Router Setup, and mant more
  const dataset = [DIRECTS, LAN, DOMESTICS, DOH_BOOTSTRAP].reduce<DNSMapping[]>((acc, item) => {
    Object.values(item).forEach((i: DNSMapping) => {
      if (i.realip) {
        acc.push(i);
      }
    });

    return acc;
  }, []);

  const getDnsMappingRuleWithoutWildcard = createGetDnsMappingRule(false);

  for (let i = 0, len = dataset.length; i < len; i++) {
    const domains = getDNSMappingDomains(dataset[i]);
    clashFakeIpFilter.ingest(surgeRuleset(domains.flatMap(getDnsMappingRuleWithoutWildcard)));
  }

  const clashFakeIpFilterIR = span.traceChildSync('build RuleIR', () => clashFakeIpFilter.compile(), SpanCategory.Compute);
  const clashFakeIpFilterArtifact = span.traceChildSync('emit mihomo/domainset', () => mihomo.domainset(clashFakeIpFilterIR), SpanCategory.Compute);
  const clashFakeIpFilterEntries = clashFakeIpFilterArtifact.content
    ? clashFakeIpFilterArtifact.content.trimEnd().split('\n').filter(Boolean)
    : [];

  return Promise.all([
    compareAndWriteFile(
      span,
      [
        '#!name=[Sukka] Always Real IP Plus',
        `#!desc=Last Updated: ${new Date().toISOString()}`,
        '',
        '[General]',
        `always-real-ip = %APPEND% ${HOSTNAMES.concat(surge).join(', ')}`
      ],
      path.resolve(OUTPUT_MODULES_DIR, 'sukka_common_always_realip.sgmodule')
    ),
    compareAndWriteFile(
      span,
      yaml.stringify(
        {
          dns: {
            'fake-ip-filter': appendArrayInPlace(
              clashFakeIpFilterEntries,
              HOSTNAMES
            )
          }
        },
        { version: '1.1' }
      ).split('\n'),
      path.join(OUTPUT_INTERNAL_DIR, 'clash_fake_ip_filter.yaml')
    )
  ]);
});
