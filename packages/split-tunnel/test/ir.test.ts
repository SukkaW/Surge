import { describe, it } from 'mocha';
import { expect } from 'earl';
import { RuleBuilder } from '../src/ir.ts';

describe('RuleBuilder', () => {
  it('starts with empty IR', () => {
    const ir = new RuleBuilder().toIR();

    expect(ir).toEqual({
      domains: [],
      domainSuffixes: [],
      domainKeywords: [],
      whitelistKeywords: [],
      domainWildcards: [],
      userAgents: [],
      processNames: [],
      processPaths: [],
      urlRegexes: [],
      ipCidrs: [],
      ipCidrsNoResolve: [],
      ipCidr6s: [],
      ipCidr6sNoResolve: [],
      ipAsns: [],
      ipAsnsNoResolve: [],
      geoips: [],
      geoipsNoResolve: [],
      sourceIpCidrs: [],
      sourcePorts: [],
      destPorts: [],
      protocols: [],
      otherRules: []
    });
  });

  it('adds, deduplicates, and whitelists domains and domain suffixes', () => {
    const builder = new RuleBuilder()
      .addDomain('example.com')
      .addDomain('sub.example.com')
      .addDomain('.dot-suffix.com')
      .bulkAddDomain(['a.test', null, 'b.test'])
      .bulkAddDomain(new Set(['c.test', null]))
      .addDomainSuffix('example.com')
      .addDomainSuffix('.another.com')
      .bulkAddDomainSuffix(['sub1.org', '.sub2.org', null])
      .bulkAddDomainSuffix(new Set(['sub3.org', null]));

    // example.com suffix supersedes exact example.com and sub.example.com
    const irBefore = builder.toIR();
    expect(irBefore.domains.sort()).toEqual([
      'a.test',
      'b.test',
      'c.test'
    ]);
    expect(irBefore.domainSuffixes.sort()).toEqual([
      'another.com',
      'dot-suffix.com',
      'example.com',
      'sub1.org',
      'sub2.org',
      'sub3.org'
    ]);

    builder
      .whitelistDomain('a.test')
      .bulkWhitelistDomain(['.sub1.org', 'b.test'])
      .bulkWhitelistDomain(new Set(['.sub2.org']));

    const irAfter = builder.toIR();
    expect(irAfter.domains.sort()).toEqual(['c.test']);
    expect(irAfter.domainSuffixes.sort()).toEqual([
      'another.com',
      'dot-suffix.com',
      'example.com',
      'sub3.org'
    ]);
  });

  it('adds keywords, whitelist keywords, and wildcards', () => {
    const builder = new RuleBuilder()
      .addDomainKeyword('google')
      .bulkAddDomainKeyword(['github', 'google'])
      .bulkAddDomainKeyword(new Set(['cloudflare']))
      .whitelistKeyword('ads')
      .bulkWhitelistKeyword(['tracker', 'ads'])
      .bulkWhitelistKeyword(new Set(['telemetry']))
      .addDomainWildcard('*.cdn.*.example.com')
      .bulkAddDomainWildcard(['a?.example.com', '*.cdn.*.example.com'])
      .bulkAddDomainWildcard(new Set(['b?.example.com']));

    const ir = builder.toIR();
    expect(ir.domainKeywords).toEqual(['google', 'github', 'cloudflare']);
    expect(ir.whitelistKeywords).toEqual(['ads', 'tracker', 'telemetry']);
    expect(ir.domainWildcards).toEqual(['*.cdn.*.example.com', 'a?.example.com', 'b?.example.com']);
  });

  it('adds non-IP matchers (UA, process name/path, url regex, source ip, ports, protocols, other rules)', () => {
    const builder = new RuleBuilder()
      .addUserAgent('curl/*')
      .bulkAddUserAgent(['Mozilla/*', 'curl/*'])
      .bulkAddUserAgent(new Set(['Safari/*']))
      .addProcessName('git')
      .bulkAddProcessName(['ssh', 'git'])
      .bulkAddProcessName(new Set(['node']))
      .addProcessPath('/usr/bin/curl')
      .bulkAddProcessPath([String.raw`C:\app\foo.exe`])
      .bulkAddProcessPath(new Set(['/opt/bin/app']))
      .addUrlRegex(String.raw`^https://example\.com/ad`)
      .bulkAddUrlRegex([String.raw`^https://a\.test/x`])
      .bulkAddUrlRegex(new Set([String.raw`^https://b\.test/y`]))
      .addSourceIpCidr('192.168.1.0/24')
      .bulkAddSourceIpCidr(['10.0.0.1'])
      .bulkAddSourceIpCidr(new Set(['172.16.0.0/12']))
      .addSourcePort(12345)
      .addSourcePort('20000-21000')
      .bulkAddSourcePort([8080, '8080'])
      .bulkAddSourcePort(new Set([9000, '9001']))
      .addDestPort(443)
      .addDestPort('80-81')
      .bulkAddDestPort(['80', 443])
      .bulkAddDestPort(new Set([8443, '8000-8080']))
      .addProtocol('udp')
      .bulkAddProtocol(['tcp', 'UDP'])
      .bulkAddProtocol(new Set(['http', 'https']))
      .addOtherRule('AND,((DOMAIN,a.com),(PROTOCOL,UDP))')
      .bulkAddOtherRule(['OR,((DOMAIN,b.com),(DOMAIN,c.com))'])
      .bulkAddOtherRule(new Set(['NOT,((DOMAIN,d.com))']));

    const ir = builder.toIR();
    expect(ir.userAgents).toEqual(['curl/*', 'Mozilla/*', 'Safari/*']);
    expect(ir.processNames).toEqual(['git', 'ssh', 'node']);
    expect(ir.processPaths).toEqual(['/usr/bin/curl', String.raw`C:\app\foo.exe`, '/opt/bin/app']);
    expect(ir.urlRegexes).toEqual([String.raw`^https://example\.com/ad`, String.raw`^https://a\.test/x`, String.raw`^https://b\.test/y`]);
    expect(ir.sourceIpCidrs).toEqual(['192.168.1.0/24', '10.0.0.1', '172.16.0.0/12']);
    expect(ir.sourcePorts).toEqual(['12345', '20000-21000', '8080', '9000', '9001']);
    expect(ir.destPorts).toEqual(['443', '80-81', '80', '8443', '8000-8080']);
    expect(ir.protocols).toEqual(['UDP', 'TCP', 'HTTP', 'HTTPS']);
    expect(ir.otherRules).toEqual([
      'AND,((DOMAIN,a.com),(PROTOCOL,UDP))',
      'OR,((DOMAIN,b.com),(DOMAIN,c.com))',
      'NOT,((DOMAIN,d.com))'
    ]);
  });

  it('adds IPv4/IPv6 CIDRs, IP-ASN, and GeoIP with resolve and no-resolve separation', () => {
    const builder = new RuleBuilder()
      .addCidr('1.1.1.1')
      .addCidr('2606:4700:4700::1111')
      .addCidr('not-an-ip')
      .addCidr('8.8.8.8/32', true)
      .addCidr('2001:4860:4860::8888', true)
      .bulkAddCidr(['9.9.9.9', '2620:fe::fe', 'invalid'])
      .bulkAddCidr(new Set(['10.0.0.0/8', 'fe80::/10', 'invalid']), true)
      .addCidr4('192.0.2.1')
      .addCidr4('198.51.100.0/24', true)
      .bulkAddCidr4(['203.0.113.1'])
      .bulkAddCidr4(new Set(['203.0.113.2']), true)
      .addCidr6('2001:db8::1')
      .addCidr6('2001:db8:1::/48', true)
      .bulkAddCidr6(['2001:db8::2'])
      .bulkAddCidr6(new Set(['2001:db8::3']), true)
      .addIpAsn(13335)
      .addIpAsn('15169', true)
      .bulkAddIpAsn([62041, '62014'])
      .bulkAddIpAsn(new Set([59930, '44907']), true)
      .addGeoip('CN')
      .addGeoip('US', true)
      .bulkAddGeoip(['JP', 'CN'])
      .bulkAddGeoip(new Set(['HK', 'TW']), true);

    const ir = builder.toIR();
    expect(ir.ipCidrs).toEqual(['1.1.1.1/32', '9.9.9.9/32', '192.0.2.1/32', '203.0.113.1/32']);
    expect(ir.ipCidrsNoResolve).toEqual(['8.8.8.8/32', '10.0.0.0/8', '198.51.100.0/24', '203.0.113.2/32']);
    expect(ir.ipCidr6s).toEqual(['2606:4700:4700::1111/128', '2620:fe::fe/128', '2001:db8::1/128', '2001:db8::2/128']);
    expect(ir.ipCidr6sNoResolve).toEqual(['2001:4860:4860::8888/128', 'fe80::/10', '2001:db8:1::/48', '2001:db8::3/128']);
    expect(ir.ipAsns).toEqual(['13335', '62041', '62014']);
    expect(ir.ipAsnsNoResolve).toEqual(['15169', '59930', '44907']);
    expect(ir.geoips).toEqual(['CN', 'JP']);
    expect(ir.geoipsNoResolve).toEqual(['US', 'HK', 'TW']);
  });

  it('returns an isolated copy of otherRules from toIR()', () => {
    const builder = new RuleBuilder().addOtherRule('RULE-1');
    const ir = builder.toIR();
    ir.otherRules.push('MUTATED');

    expect(builder.toIR().otherRules).toEqual(['RULE-1']);
  });
});
