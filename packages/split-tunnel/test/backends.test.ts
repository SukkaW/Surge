import { tracingChannel } from 'node:diagnostics_channel';
import { describe, it } from 'mocha';
import { expect } from 'earl';
import { RuleSet } from '../src/index.ts';
import type { RuleIR } from '../src/index.ts';
import { surge } from '../src/surge.ts';
import { mihomo } from '../src/mihomo.ts';
import { legacyClashPremium } from '../src/legacy-clash-premium.ts';
import { singBox, singboxSourceToLines } from '../src/sing-box.ts';
import { surfboard } from '../src/surfboard.ts';
import { adGuardHome } from '../src/adguardhome.ts';
import { TRACE_CHANNELS } from '../src/trace.ts';
import type { EmitTraceContext } from '../src/trace.ts';

function bodyLines(content: string | null): string[] | null {
  if (content === null) return null;
  const lines = content.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

describe('Stateless format backends', () => {
  it('merges sorted domains and domainSuffixes in deterministic length-then-lex order', () => {
    const ir: RuleIR = {
      ...new RuleSet().compile(),
      domains: ['a.com', 'b.com', 'zzzz.com'],
      domainSuffixes: ['a.com', 'c.org']
    };

    expect(bodyLines(surge.ruleset(ir).content)).toEqual([
      'DOMAIN,a.com',
      'DOMAIN-SUFFIX,a.com',
      'DOMAIN,b.com',
      'DOMAIN-SUFFIX,c.org',
      'DOMAIN,zzzz.com'
    ]);

    const irSuffixTail: RuleIR = {
      ...new RuleSet().compile(),
      domains: ['a.com'],
      domainSuffixes: ['b.com', 'long.example.org']
    };
    expect(bodyLines(surge.ruleset(irSuffixTail).content)).toEqual([
      'DOMAIN,a.com',
      'DOMAIN-SUFFIX,b.com',
      'DOMAIN-SUFFIX,long.example.org'
    ]);
  });

  it('preserves domain-plus-keyword regression across standalone domainsets and keyword-emitting rulesets without mutating IR', () => {
    const ir = new RuleSet()
      .addDomain(['bad-ad.example.com', 'keep.example.com'])
      .addDomainSuffix(['bad-ad.org', 'keep.org'])
      .addDomainKeyword('bad-ad')
      .compile();

    // Standalone domainsets do NOT emit keywords, so they MUST keep bad-ad.example.com and bad-ad.org
    const sDom = surge.domainset(ir);
    const mDom = mihomo.domainset(ir);
    expect(bodyLines(sDom.content)).toEqual(['.keep.org', '.bad-ad.org', 'keep.example.com', 'bad-ad.example.com']);
    expect(bodyLines(mDom.content)).toEqual(['+.keep.org', '+.bad-ad.org', 'keep.example.com', 'bad-ad.example.com']);
    expect(sDom.unsupported).toEqual({});
    expect(mDom.unsupported).toEqual({});

    // Rulesets that emit the covering keyword omit redundant domains/suffixes
    const sRule = surge.ruleset(ir);
    const mRule = mihomo.classical(ir);
    const lRule = legacyClashPremium.classical(ir);
    const sbRule = surfboard.ruleset(ir);
    const sing = singBox.ruleset(ir);
    const agh = adGuardHome.filter(ir);

    expect(bodyLines(sRule.content)).toEqual(['DOMAIN-SUFFIX,keep.org', 'DOMAIN,keep.example.com', 'DOMAIN-KEYWORD,bad-ad']);
    expect(bodyLines(mRule.content)).toEqual(['DOMAIN-SUFFIX,keep.org', 'DOMAIN,keep.example.com', 'DOMAIN-KEYWORD,bad-ad']);
    expect(bodyLines(lRule.content)).toEqual(['DOMAIN-SUFFIX,keep.org', 'DOMAIN,keep.example.com', 'DOMAIN-KEYWORD,bad-ad']);
    expect(bodyLines(sbRule.content)).toEqual(['DOMAIN-SUFFIX,keep.org', 'DOMAIN,keep.example.com', 'DOMAIN-KEYWORD,bad-ad']);
    expect(JSON.parse(sing.content!).rules[0]).toEqual({
      domain: ['keep.example.com'],
      domain_suffix: ['keep.org'],
      domain_keyword: ['bad-ad']
    });
    expect(bodyLines(agh.content)).toEqual(['||keep.org^', '|keep.example.com^', '/bad-ad/']);

    // Emitting in any order does not mutate IR; emitting domainset again yields identical result
    expect(surge.domainset(ir)).toEqual(sDom);
    expect(ir.domains).toEqual(['keep.example.com', 'bad-ad.example.com']);
    expect(ir.domainSuffixes).toEqual(['keep.org', 'bad-ad.org']);
  });

  it('formats Surge and Surfboard rulesets and guards foreign passthrough dialects', () => {
    const rs = new RuleSet()
      .addDomain('a.com')
      .addDomainSuffix('b.com')
      .addDomainKeyword('kw')
      .addDomainWildcard('*.c.com')
      .addUserAgent('curl/*')
      .addProcessName('git')
      .addProcessPath('/usr/bin/git')
      .addUrlRegex(String.raw`^https://a\.com/x`)
      .addSourceIpCidr('10.0.0.1')
      .addSourcePort(1234)
      .addDestPort(443)
      .addProtocol('udp')
      .addPassthrough('surge', 'AND,((DOMAIN,x.com),(PROTOCOL,UDP))')
      .addPassthrough('mihomo', 'SUB-RULE,(DOMAIN,y.com),sub')
      .addCidr4('1.1.1.1')
      .addCidr6('2001:db8::1')
      .addIpAsn(13335)
      .addGeoip('CN');
    rs.noResolve
      .addCidr4('8.8.8.8')
      .addCidr6('2001:db8::2')
      .addIpAsn(15169)
      .addGeoip('US');

    const ir = rs.compile();
    const surgeOut = surge.ruleset(ir);
    const surfboardOut = surfboard.ruleset(ir);

    expect(surgeOut.unsupported).toEqual({ passthrough: 1 });
    expect(bodyLines(surgeOut.content)).toEqual([
      'DOMAIN,a.com',
      'DOMAIN-SUFFIX,b.com',
      'DOMAIN-KEYWORD,kw',
      'PROTOCOL,UDP',
      'DOMAIN-WILDCARD,*.c.com',
      'USER-AGENT,curl/*',
      'PROCESS-NAME,git',
      'PROCESS-NAME,/usr/bin/git',
      'SRC-IP,10.0.0.1',
      'SRC-PORT,1234',
      'DEST-PORT,443',
      'AND,((DOMAIN,x.com),(PROTOCOL,UDP))',
      String.raw`URL-REGEX,^https://a\.com/x`,
      'IP-CIDR,8.8.8.8/32,no-resolve',
      'IP-CIDR6,2001:db8::2/128,no-resolve',
      'IP-ASN,15169,no-resolve',
      'GEOIP,US,no-resolve',
      'IP-CIDR,1.1.1.1/32',
      'IP-CIDR6,2001:db8::1/128',
      'IP-ASN,13335',
      'GEOIP,CN'
    ]);

    expect(bodyLines(surfboardOut.content)).toEqual([
      'DOMAIN,a.com',
      'DOMAIN-SUFFIX,b.com',
      'DOMAIN-KEYWORD,kw',
      'PROTOCOL,UDP',
      'PROCESS-NAME,git',
      'PROCESS-NAME,/usr/bin/git',
      'SRC-IP,10.0.0.1',
      'IN-PORT,1234',
      'DEST-PORT,443',
      'IP-CIDR,8.8.8.8/32,no-resolve',
      'IP-CIDR6,2001:db8::2/128,no-resolve',
      'GEOIP,US,no-resolve',
      'IP-CIDR,1.1.1.1/32',
      'IP-CIDR6,2001:db8::1/128',
      'GEOIP,CN'
    ]);
    expect(surfboardOut.unsupported).toEqual({
      'domain-wildcard': 1,
      'user-agent': 1,
      'url-regex': 1,
      'ip-asn': 2,
      passthrough: 2
    });
  });

  it('formats Mihomo classical, ipcidr, and Legacy Clash Premium classical with partial unsupported tracking', () => {
    const rs = new RuleSet()
      .addDomain('a.com')
      .addDomainSuffix('b.com')
      .addDomainKeyword('kw')
      .addDomainWildcard('*.c.com')
      .addProcessName('git')
      .addProcessPath('/usr/bin/git')
      .addSourceIpCidr(['10.0.0.0/8', '192.168.1.1', '2001:db8::1', '2001:db8::/32', 'not-an-ip'])
      .addSourcePort(1234)
      .addDestPort(443)
      .addProtocol(['udp', 'tcp', 'http'])
      .addCidr4('1.1.1.1')
      .addCidr6('2001:db8::1')
      .addIpAsn(13335)
      .addGeoip('CN');
    rs.noResolve
      .addCidr4('8.8.8.8')
      .addCidr6('2001:db8::2')
      .addIpAsn(15169)
      .addGeoip('US');

    const ir = rs.compile();
    const mihomoOut = mihomo.classical(ir);
    const legacyOut = legacyClashPremium.classical(ir);
    const ipsetOut = mihomo.ipcidr(ir);

    expect(bodyLines(mihomoOut.content)).toEqual([
      'DOMAIN,a.com',
      'DOMAIN-SUFFIX,b.com',
      'DOMAIN-KEYWORD,kw',
      'NETWORK,UDP',
      'NETWORK,TCP',
      'DOMAIN-WILDCARD,*.c.com',
      'PROCESS-NAME,git',
      'PROCESS-PATH,/usr/bin/git',
      'SRC-IP-CIDR,10.0.0.0/8',
      'SRC-IP-CIDR,192.168.1.1/32',
      'SRC-IP-CIDR6,2001:db8::/32',
      'SRC-IP-CIDR6,2001:db8::1/128',
      'SRC-PORT,1234',
      'DST-PORT,443',
      'IP-CIDR,8.8.8.8/32,no-resolve',
      'IP-CIDR6,2001:db8::2/128,no-resolve',
      'IP-ASN,15169,no-resolve',
      'GEOIP,US,no-resolve',
      'IP-CIDR,1.1.1.1/32',
      'IP-CIDR6,2001:db8::1/128',
      'IP-ASN,13335',
      'GEOIP,CN'
    ]);
    expect(mihomoOut.unsupported).toEqual({
      'src-ip-cidr': 1,
      protocol: 1
    });

    expect(legacyOut.unsupported).toEqual({
      'domain-wildcard': 1,
      'src-ip-cidr': 1,
      protocol: 1,
      'ip-asn': 2
    });
    expect(bodyLines(legacyOut.content)!).toInclude('SRC-IP-CIDR6,2001:db8::/32');
    expect(bodyLines(legacyOut.content)!).not.toInclude('DOMAIN-WILDCARD,*.c.com');
    expect(bodyLines(legacyOut.content)!).not.toInclude('IP-ASN,13335');

    expect(bodyLines(ipsetOut.content)).toEqual([
      '8.8.8.8/32',
      '2001:db8::2/128',
      '1.1.1.1/32',
      '2001:db8::1/128'
    ]);
    expect(ipsetOut.unsupported).toEqual({});

    // Omit NETWORK when only unsupported protocols exist
    const httpOnly = new RuleSet().addProtocol('http').compile();
    expect(mihomo.classical(httpOnly).content).toEqual('\n');
    expect(mihomo.classical(httpOnly).unsupported).toEqual({ protocol: 1 });
    expect(legacyClashPremium.classical(httpOnly).content).toEqual('\n');
    expect(legacyClashPremium.classical(httpOnly).unsupported).toEqual({ protocol: 1 });
  });

  it('does not count columns outside the requested projection as unsupported', () => {
    const ir = new RuleSet()
      .addDomain('bad-ad.example.com')
      .addDomainKeyword('bad-ad')
      .addCidr('192.0.2.1')
      .compile();

    const sDom = surge.domainset(ir);
    const mDom = mihomo.domainset(ir);
    const mIp = mihomo.ipcidr(ir);

    expect(bodyLines(sDom.content)).toEqual(['bad-ad.example.com']);
    expect(bodyLines(mDom.content)).toEqual(['bad-ad.example.com']);
    expect(bodyLines(mIp.content)).toEqual(['192.0.2.1/32']);
    expect(sDom.unsupported).toEqual({});
    expect(mDom.unsupported).toEqual({});
    expect(mIp.unsupported).toEqual({});

    // Keyword-emitting ruleset still omits the redundant domain while keeping the keyword
    expect(bodyLines(surge.ruleset(ir).content)).toEqual(['DOMAIN-KEYWORD,bad-ad', 'IP-CIDR,192.0.2.1/32']);
  });

  it('formats sing-box version 2 JSON and singboxSourceToLines edge cases', () => {
    const ir = new RuleSet()
      .addDomain('a.com')
      .addDomainSuffix('b.com')
      .addDomainKeyword('kw')
      .addCidr4('1.1.1.1')
      .addCidr6('2001:db8::1')
      .addIpAsn(13335)
      .compile();

    const out = singBox.ruleset(ir);
    expect(out.contentHash).toEqual(null);
    expect(out.unsupported).toEqual({ 'ip-asn': 1 });
    expect(JSON.parse(out.content!)).toEqual({
      version: 2,
      rules: [
        {
          domain: ['a.com'],
          domain_suffix: ['b.com'],
          domain_keyword: ['kw'],
          ip_cidr: ['1.1.1.1/32', '2001:db8::1/128']
        }
      ]
    });

    const longDomains = [
      'very-long-subdomain-0.example.com',
      'very-long-subdomain-1.example.com',
      'very-long-subdomain-2.example.com',
      'very-long-subdomain-3.example.com',
      'very-long-subdomain-4.example.com'
    ];
    const lines = singboxSourceToLines({
      domain: [],
      domain_suffix: longDomains,
      domain_keyword: ['x'.repeat(110)]
    });
    expect(JSON.parse(lines.join('\n'))).toEqual({
      version: 2,
      rules: [
        {
          domain: [],
          domain_suffix: longDomains,
          domain_keyword: ['x'.repeat(110)]
        }
      ]
    });
    expect(lines).toInclude('      "domain": [],');

    expect(() => singboxSourceToLines({
      domain: 'bad' as unknown as string[],
      domain_suffix: []
    })).toThrow(TypeError);

    const hugeKey = 'k'.repeat(120);
    const tinyBudgetLines = singboxSourceToLines({
      domain: [],
      domain_suffix: [],
      [hugeKey]: ['a']
    });
    expect(JSON.parse(tinyBudgetLines.join('\n')).rules[0][hugeKey]).toEqual(['a']);
  });

  it('formats AdGuard Home filters including wildcards, keywords, resolving IPs, and no-resolve unsupported counts', () => {
    const rs = new RuleSet()
      .addDomain('a.com')
      .addDomainSuffix('b.com')
      .addDomainKeyword('ad.track')
      .addDomainWildcard(['*.cdn?.example.com', 'sub?.example.com'])
      .addCidr4(['1.1.1.1', '10.0.0.0/24'])
      .addCidr6(['2001:db8::1', '2001:db8::/32']);
    rs.noResolve
      .addCidr4('8.8.8.8')
      .addCidr6('2001:db8::2');

    const ir = rs.compile();
    const agh = adGuardHome.filter(ir);

    expect(bodyLines(agh.content)).toEqual([
      '|a.com^',
      '||b.com^',
      String.raw`/ad\.track/`,
      '||cdn*.example.com^',
      '|sub*.example.com^',
      '||1.1.1.1',
      '||10.0.0.0/24^',
      '||2001:db8::/32'
    ]);
    expect(agh.unsupported).toEqual({
      'ip-cidr': 1,
      'ip-cidr6': 1
    });

    // Separate /128 IPv6 outside /32 renders without /128 suffix
    const v6Host = new RuleSet().addCidr6('2606:4700:4700::1111').compile();
    expect(bodyLines(adGuardHome.filter(v6Host).content)).toEqual(['||2606:4700:4700::1111']);
  });

  it('handles empty bodies with banner metadata and emits stable backend/format trace events', () => {
    const emptyIR = new RuleSet().compile();
    const date = new Date('2026-01-01T00:00:00.000Z');
    const emptyWithBanner = surge.domainset(emptyIR, { title: 'Empty', date });

    expect(emptyWithBanner.content!).toInclude('# Size: 0\n');
    expect(emptyWithBanner.content!).not.toInclude('#########################################\n\n################## EOF ##################');

    const seen: EmitTraceContext[] = [];
    const ch = tracingChannel<EmitTraceContext>(TRACE_CHANNELS.emit);
    const sub = {
      start(ctx: EmitTraceContext) {
        seen.push({ backend: ctx.backend, format: ctx.format });
      }
    };
    ch.subscribe(sub);
    try {
      surge.domainset(emptyIR);
      surge.ruleset(emptyIR);
      mihomo.domainset(emptyIR);
      mihomo.classical(emptyIR);
      mihomo.ipcidr(emptyIR);
      legacyClashPremium.classical(emptyIR);
      singBox.ruleset(emptyIR);
      surfboard.ruleset(emptyIR);
      adGuardHome.filter(emptyIR);
    } finally {
      ch.unsubscribe(sub);
    }

    expect(seen).toEqual([
      { backend: 'surge', format: 'domainset' },
      { backend: 'surge', format: 'ruleset' },
      { backend: 'mihomo', format: 'domainset' },
      { backend: 'mihomo', format: 'classical' },
      { backend: 'mihomo', format: 'ipcidr' },
      { backend: 'legacy-clash-premium', format: 'classical' },
      { backend: 'sing-box', format: 'ruleset' },
      { backend: 'surfboard', format: 'ruleset' },
      { backend: 'adguardhome', format: 'filter' }
    ]);
  });
});
