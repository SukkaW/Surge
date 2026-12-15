import { describe, it } from 'mocha';
import { expect } from 'earl';
import { RuleBuilder } from '../src/ir.ts';
import { RuleWriter, writeRuleIR } from '../src/writer.ts';
import { SurgeDomainSetWriter, SurgeRuleSetWriter } from '../src/writer/surge.ts';
import { ClashDomainSetWriter, ClashIpSetWriter, ClashClassicRuleSetWriter } from '../src/writer/clash.ts';
import { LegacyClashPremiumRuleSetWriter } from '../src/writer/legacy-clash-premium.ts';
import { SingboxWriter, singboxSourceToLines } from '../src/writer/singbox.ts';
import { SurfboardRuleSetWriter } from '../src/writer/surfboard.ts';
import { AdGuardHomeWriter } from '../src/writer/adguardhome.ts';

class EmptyWriter extends RuleWriter {
  public readonly name = 'empty';

  private readonly result = null;

  public toLines(): null {
    return this.result;
  }
}

describe('RuleWriter default unsupported tracking', () => {
  it('treats all rule kinds as unsupported by default and tracks counts', () => {
    const builder = new RuleBuilder()
      .addDomain('a.com')
      .addDomainSuffix('b.com')
      .addDomainKeyword('kw')
      .addDomainWildcard('*.c.com')
      .addUserAgent('curl/*')
      .addProcessName('git')
      .addProcessPath('/usr/bin/git')
      .addUrlRegex(String.raw`^https://example\.com/ad`)
      .addCidr4('1.1.1.1')
      .addCidr6('2001:db8::1')
      .addGeoip('CN')
      .addIpAsn(13335)
      .addSourceIpCidr('10.0.0.1')
      .addSourcePort(1234)
      .addDestPort(443)
      .addProtocol('tcp')
      .addOtherRule('FINAL,DIRECT');

    const writer = new EmptyWriter();
    writeRuleIR(builder.toIR(), writer);

    expect(writer.toLines()).toEqual(null);
    expect(writer.unsupportedCount).toEqual(17);
    expect(writer.getUnsupportedCounts()).toEqual({
      domain: 1,
      'domain-suffix': 1,
      'domain-keyword': 1,
      'domain-wildcard': 1,
      'user-agent': 1,
      'process-name': 1,
      'process-path': 1,
      'url-regex': 1,
      'ip-cidr': 1,
      'ip-cidr6': 1,
      geoip: 1,
      'ip-asn': 1,
      'src-ip-cidr': 1,
      'src-port': 1,
      'dst-port': 1,
      protocol: 1,
      other: 1
    });
  });

  it('no-ops when writers array is empty and ignores zero-count unsupported records', () => {
    const ir = new RuleBuilder().addDomain('example.com').toIR();
    writeRuleIR(ir, []);

    const writer = new EmptyWriter();
    writer.writeDomainKeywords(new Set());
    expect(writer.unsupportedCount).toEqual(0);
    expect(writer.getUnsupportedCounts()).toEqual({});
  });
});

describe('writeRuleIR pipeline', () => {
  it('punycodes IDNs, sorts by length then lex, filters by keywords/whitelists, and merges IPv4 CIDRs', () => {
    const ir = new RuleBuilder()
      .addDomain('bücher.example')
      .addDomain('bb.com')
      .addDomain('aa.com')
      .addDomain('z.com')
      .addDomain('bad-ad.example.com')
      .addDomain('whitelisted-host.com')
      .addDomain('invalid domain with spaces')
      .addDomainSuffix('sub.org')
      .addDomainKeyword('bad-ad')
      .addDomainKeyword('keep-kw')
      .addDomainKeyword('drop-kw')
      .whitelistKeyword('whitelisted-host')
      .whitelistKeyword('drop-kw')
      .addDomainWildcard('*.ok.test')
      .addDomainWildcard('*.bad-ad.test')
      .addCidr4('192.168.0.0/25')
      .addCidr4('192.168.0.128/25')
      .addCidr4('10.0.0.0/25', true)
      .addCidr4('10.0.0.128/25', true)
      .toIR();

    const surge = new SurgeRuleSetWriter();
    writeRuleIR(ir, [surge]);

    expect(surge.toLines()).toEqual([
      'DOMAIN,z.com',
      'DOMAIN,aa.com',
      'DOMAIN,bb.com',
      'DOMAIN-SUFFIX,sub.org',
      'DOMAIN,xn--bcher-kva.example',
      'DOMAIN-KEYWORD,bad-ad',
      'DOMAIN-KEYWORD,keep-kw',
      'DOMAIN-WILDCARD,*.ok.test',
      'IP-CIDR,10.0.0.0/24,no-resolve',
      'IP-CIDR,192.168.0.0/24'
    ]);
  });

  it('handles equal-length identical-domain tiebreak', () => {
    const ir = new RuleBuilder().toIR();
    ir.domains = ['b.com', 'a.com', 'a.com'];

    const writer = new SurgeRuleSetWriter();
    writeRuleIR(ir, writer);

    expect(writer.toLines()).toEqual([
      'DOMAIN,a.com',
      'DOMAIN,a.com',
      'DOMAIN,b.com'
    ]);
  });

  it('matches domainToASCII across ASCII fast-path and fallback edge cases', () => {
    const ir = new RuleBuilder().toIR();
    ir.domains = [
      '',
      'Example.COM',
      'foo.123',
      'foo.0x1',
      '123.456',
      '1.2.3.4.',
      '_dmarc.example.com',
      'xn--bcher-kva.example'
    ];
    ir.domainSuffixes = ['foo.123', 'sub-1.example.org'];

    const writer = new SurgeRuleSetWriter();
    writeRuleIR(ir, writer);

    expect(writer.toLines()).toEqual([
      'DOMAIN,1.2.3.4',
      'DOMAIN,123.0.1.200',
      'DOMAIN,example.com',
      'DOMAIN-SUFFIX,sub-1.example.org',
      'DOMAIN,_dmarc.example.com',
      'DOMAIN,xn--bcher-kva.example'
    ]);
  });
});

describe('Format writers', () => {
  it('SurgeDomainSetWriter and ClashDomainSetWriter format domainsets and count skipped non-domain rules', () => {
    const ir = new RuleBuilder()
      .addDomain('example.com')
      .addDomainSuffix('test.org')
      .addDomainKeyword('foo')
      .toIR();

    const surge = new SurgeDomainSetWriter();
    const clash = new ClashDomainSetWriter();
    writeRuleIR(ir, [surge, clash]);

    expect(surge.toLines()).toEqual(['.test.org', 'example.com']);
    expect(clash.toLines()).toEqual(['+.test.org', 'example.com']);
    expect(surge.unsupportedCount).toEqual(1);
    expect(clash.unsupportedCount).toEqual(1);
  });

  it('SurgeRuleSetWriter and SurfboardRuleSetWriter format rulesets', () => {
    const ir = new RuleBuilder()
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
      .addOtherRule('AND,((DOMAIN,x.com),(PROTOCOL,UDP))')
      .addCidr4('1.1.1.1')
      .addCidr4('8.8.8.8', true)
      .addCidr6('2001:db8::1')
      .addCidr6('2001:db8::2', true)
      .addIpAsn(13335)
      .addIpAsn(15169, true)
      .addGeoip('CN')
      .addGeoip('US', true)
      .toIR();

    const surge = new SurgeRuleSetWriter();
    const surfboard = new SurfboardRuleSetWriter();
    writeRuleIR(ir, [surge, surfboard]);

    expect(surge.unsupportedCount).toEqual(0);
    expect(surge.toLines()).toEqual([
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

    expect(surfboard.toLines()).toEqual([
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
    expect(surfboard.getUnsupportedCounts()).toEqual({
      'domain-wildcard': 1,
      'user-agent': 1,
      'url-regex': 1,
      'ip-asn': 2,
      other: 1
    });
  });

  it('ClashClassicRuleSetWriter, LegacyClashPremiumRuleSetWriter, and ClashIpSetWriter format Clash outputs', () => {
    const ir = new RuleBuilder()
      .addDomain('a.com')
      .addDomainSuffix('b.com')
      .addDomainKeyword('kw')
      .addDomainWildcard('*.c.com')
      .addProcessName('git')
      .addProcessPath('/usr/bin/git')
      .addSourceIpCidr('10.0.0.0/8')
      .addSourceIpCidr('192.168.1.1')
      .addSourceIpCidr('2001:db8::1')
      .addSourceIpCidr('not-an-ip')
      .addSourcePort(1234)
      .addDestPort(443)
      .addProtocol('udp')
      .addProtocol('tcp')
      .addProtocol('http')
      .addCidr4('1.1.1.1')
      .addCidr4('8.8.8.8', true)
      .addCidr6('2001:db8::1')
      .addCidr6('2001:db8::2', true)
      .addIpAsn(13335)
      .addIpAsn(15169, true)
      .addGeoip('CN')
      .addGeoip('US', true)
      .toIR();

    const clash = new ClashClassicRuleSetWriter();
    const legacy = new LegacyClashPremiumRuleSetWriter();
    const ipset = new ClashIpSetWriter();
    writeRuleIR(ir, [clash, legacy, ipset]);

    expect(clash.toLines()).toEqual([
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
    expect(clash.getUnsupportedCounts()).toEqual({
      'src-ip-cidr': 1,
      protocol: 1
    });

    expect(legacy.getUnsupportedCounts()).toEqual({
      'domain-wildcard': 1,
      'src-ip-cidr': 1,
      protocol: 1,
      'ip-asn': 2
    });
    expect(legacy.toLines()).not.toInclude('DOMAIN-WILDCARD,*.c.com');
    expect(legacy.toLines()).not.toInclude('IP-ASN,13335');

    expect(ipset.toLines()).toEqual([
      '8.8.8.8/32',
      '2001:db8::2/128',
      '1.1.1.1/32',
      '2001:db8::1/128'
    ]);
  });

  it('SingboxWriter and singboxSourceToLines emit valid compact-pretty JSON', () => {
    const ir = new RuleBuilder()
      .addDomain('a.com')
      .addDomainSuffix('b.com')
      .addDomainKeyword('kw')
      .addCidr4('1.1.1.1')
      .addCidr6('2001:db8::1')
      .toIR();

    const singbox = new SingboxWriter();
    writeRuleIR(ir, singbox);

    expect(singbox.rule).toEqual({
      domain: ['a.com'],
      domain_suffix: ['b.com'],
      domain_keyword: ['kw'],
      ip_cidr: ['1.1.1.1/32', '2001:db8::1/128']
    });
    expect(JSON.parse(singbox.toLines().join('\n'))).toEqual({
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

    // Empty arrays inline as [] and overflowing arrays expand multiline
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

    // Non-array guard and budget < 2 edge case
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

  it('AdGuardHomeWriter formats domains, keywords, wildcards, and resolving IPs while counting no-resolve IPs', () => {
    const ir = new RuleBuilder()
      .addDomain('a.com')
      .addDomainSuffix('b.com')
      .addDomainKeyword('ad.track')
      .addDomainWildcard('*.cdn?.example.com')
      .addDomainWildcard('sub?.example.com')
      .addCidr4('1.1.1.1')
      .addCidr4('10.0.0.0/24')
      .addCidr4('8.8.8.8', true)
      .addCidr6('2001:db8::1')
      .addCidr6('2001:db8::/32')
      .addCidr6('2001:db8::2', true)
      .toIR();

    const agh = new AdGuardHomeWriter();
    writeRuleIR(ir, agh);

    expect(agh.toLines()).toEqual([
      '|a.com^',
      '||b.com^',
      String.raw`/ad\.track/`,
      '||cdn*.example.com^',
      '|sub*.example.com^',
      '||1.1.1.1',
      '||10.0.0.0/24^',
      '||2001:db8::1',
      '||2001:db8::/32'
    ]);
    expect(agh.getUnsupportedCounts()).toEqual({
      'ip-cidr': 1,
      'ip-cidr6': 1
    });
  });
});
