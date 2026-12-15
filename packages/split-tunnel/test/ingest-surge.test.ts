import { describe, it } from 'mocha';
import { expect } from 'earl';
import { RuleBuilder } from '../src/ir.ts';
import { ingestSurgeDomainset, ingestSurgeRuleset } from '../src/ingest/surge.ts';

describe('ingestSurgeDomainset', () => {
  it('ingests domains and domain suffixes from arrays, stripping comments and whitespace', () => {
    const builder = new RuleBuilder();
    ingestSurgeDomainset(builder, [
      '',
      '   ',
      '# full-line hash comment',
      '// full-line slash comment',
      '  example.com  ',
      '.sub.org # trailing comment',
      'inline.net#no-space-comment'
    ]);

    const ir = builder.toIR();
    expect(ir.domains.sort()).toEqual([
      'example.com',
      'inline.net'
    ]);
    expect(ir.domainSuffixes).toEqual(['sub.org']);
  });

  it('supports non-array iterables', () => {
    const builder = new RuleBuilder();
    ingestSurgeDomainset(builder, new Set(['a.com', '.b.com', '# ignored']));

    const ir = builder.toIR();
    expect(ir.domains).toEqual(['a.com']);
    expect(ir.domainSuffixes).toEqual(['b.com']);
  });
});

describe('ingestSurgeRuleset', () => {
  it('ingests all supported Surge ruleset directives from arrays', () => {
    const builder = new RuleBuilder();
    ingestSurgeRuleset(builder, [
      '',
      '# comment',
      '// slash comment',
      'DOMAIN,a.com # inline comment',
      'domain-suffix,b.com',
      'DOMAIN-KEYWORD,kw',
      'DOMAIN-WILDCARD,*.c.com',
      'USER-AGENT,curl/*',
      'PROCESS-NAME,git',
      'PROCESS-NAME,/usr/bin/git',
      String.raw`PROCESS-NAME,C:\Windows\app.exe`,
      String.raw`URL-REGEX,^https://example\.com/ad`,
      'IP-CIDR,1.1.1.1/32',
      'IP-CIDR,8.8.8.8/32,no-resolve',
      'IP-CIDR6,2001:db8::1/128',
      'IP-CIDR6,2001:db8::2/128,no-resolve',
      'IP-ASN,13335',
      'IP-ASN,15169,no-resolve',
      'GEOIP,CN',
      'GEOIP,US,no-resolve',
      'SRC-IP,10.0.0.1',
      'SRC-PORT,1234',
      'DEST-PORT,443',
      'PROTOCOL,udp',
      'AND,((DOMAIN,x.com),(PROTOCOL,UDP))'
    ]);

    expect(builder.toIR()).toEqual({
      domains: ['a.com'],
      domainSuffixes: ['b.com'],
      domainKeywords: ['kw'],
      whitelistKeywords: [],
      domainWildcards: ['*.c.com'],
      userAgents: ['curl/*'],
      processNames: ['git'],
      processPaths: ['/usr/bin/git', String.raw`C:\Windows\app.exe`],
      urlRegexes: [String.raw`^https://example\.com/ad`],
      ipCidrs: ['1.1.1.1/32'],
      ipCidrsNoResolve: ['8.8.8.8/32'],
      ipCidr6s: ['2001:db8::1/128'],
      ipCidr6sNoResolve: ['2001:db8::2/128'],
      ipAsns: ['13335'],
      ipAsnsNoResolve: ['15169'],
      geoips: ['CN'],
      geoipsNoResolve: ['US'],
      sourceIpCidrs: ['10.0.0.1'],
      sourcePorts: ['1234'],
      destPorts: ['443'],
      protocols: ['UDP'],
      otherRules: ['AND,((DOMAIN,x.com),(PROTOCOL,UDP))']
    });
  });

  it('throws TypeError when URL-REGEX contains a comma', () => {
    const builder = new RuleBuilder();
    expect(() => ingestSurgeRuleset(builder, [String.raw`URL-REGEX,^https://example\.com/\d{1,3}`])).toThrow(TypeError);
  });

  it('supports non-array iterables', () => {
    const builder = new RuleBuilder();
    ingestSurgeRuleset(builder, new Set(['DOMAIN,iter.test', '// skip']));

    expect(builder.toIR().domains).toEqual(['iter.test']);
  });
});
