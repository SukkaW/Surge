import { describe, it } from 'mocha';
import { expect } from 'earl';
import { RuleSet } from 'split-tunnel';
import { surge } from 'split-tunnel/surge';
import { surgeDomainset, surgeRuleset } from './ingest-surge';

describe('surgeDomainset', () => {
  it('ingests domains and domain suffixes while stripping #, //, ;, and inline # comments and supports replay', () => {
    const source = surgeDomainset([
      '',
      '  ',
      '# full line comment',
      '// slash comment',
      '; semicolon comment',
      'example.com',
      '.suffix.org',
      'inline.test # trailing #2 comment',
      '  .padded.net  '
    ]);

    const ir1 = new RuleSet().ingest(source).compile();
    const ir2 = new RuleSet().ingest(source).addDomain('extra.test').compile();

    expect(ir1.domains).toEqual(['example.com', 'inline.test']);
    expect(ir1.domainSuffixes).toEqual(['padded.net', 'suffix.org']);
    expect(ir2.domains).toEqual(['extra.test', 'example.com', 'inline.test']);
  });
});

describe('surgeRuleset', () => {
  it('ingests supported Surge ruleset directives and guards malformed lines and URL-REGEX commas', () => {
    const ir = new RuleSet().ingest(surgeRuleset([
      '# comment',
      '; semicolon comment',
      'DOMAIN,a.com # inline comment',
      'DOMAIN-SUFFIX,b.com',
      'DOMAIN-KEYWORD,kw',
      'DOMAIN-WILDCARD,*.c.com',
      'USER-AGENT,curl/*',
      'PROCESS-NAME,git',
      'PROCESS-NAME,/usr/bin/git',
      String.raw`URL-REGEX,^https://a\.com/path#frag`,
      'IP-CIDR,1.1.1.1/32',
      'IP-CIDR,8.8.8.8/32,no-resolve',
      'IP-CIDR6,2001:db8::/32',
      'IP-CIDR6,2001:db8:1::/48,no-resolve',
      'IP-ASN,13335',
      'IP-ASN,15169,no-resolve',
      'GEOIP,CN',
      'GEOIP,US,no-resolve',
      'SRC-IP,10.0.0.0/8',
      'SRC-PORT,1234',
      'DEST-PORT,443',
      'PROTOCOL,udp',
      'AND,((DOMAIN,x.com),(PROTOCOL,UDP))',
      'MALFORMED_NO_COMMA'
    ])).compile();

    expect(ir.domains).toEqual(['a.com']);
    expect(ir.domainSuffixes).toEqual(['b.com']);
    expect(ir.domainKeywords).toEqual(['kw']);
    expect(ir.domainWildcards).toEqual(['*.c.com']);
    expect(ir.userAgents).toEqual(['curl/*']);
    expect(ir.processNames).toEqual(['git']);
    expect(ir.processPaths).toEqual(['/usr/bin/git']);
    expect(ir.urlRegexes).toEqual([String.raw`^https://a\.com/path#frag`]);
    expect(ir.ip.ipv4).toEqual(['1.1.1.1/32']);
    expect(ir.noResolve.ipv4).toEqual(['8.8.8.8/32']);
    expect(ir.ip.ipv6).toEqual(['2001:db8::/32']);
    expect(ir.noResolve.ipv6).toEqual(['2001:db8:1::/48']);
    expect(ir.ip.asns).toEqual(['13335']);
    expect(ir.noResolve.asns).toEqual(['15169']);
    expect(ir.ip.geoips).toEqual(['CN']);
    expect(ir.noResolve.geoips).toEqual(['US']);
    expect(ir.sourceIpCidrs).toEqual(['10.0.0.0/8']);
    expect(ir.sourcePorts).toEqual(['1234']);
    expect(ir.destinationPorts).toEqual(['443']);
    expect(ir.protocols).toEqual(['UDP']);
    expect(ir.passthrough).toEqual([
      { dialect: 'surge', rule: 'AND,((DOMAIN,x.com),(PROTOCOL,UDP))' },
      { dialect: 'surge', rule: 'MALFORMED_NO_COMMA' }
    ]);

    expect(() => new RuleSet().ingest(surgeRuleset([
      String.raw`URL-REGEX,^https://example\.com/\d{1,3}`
    ]))).toThrow(TypeError);
  });

  it('rejects empty DOMAIN-KEYWORD directives including whitespace-only and comment-only values', () => {
    const badLines = ['DOMAIN-KEYWORD,', 'DOMAIN-KEYWORD,   ', 'DOMAIN-KEYWORD,   # trailing comment'];
    for (let i = 0, len = badLines.length; i < len; i++) {
      const line = badLines[i];
      expect(() => new RuleSet().ingest(surgeRuleset(['DOMAIN,keep.example', line]))).toThrow(TypeError);

      // Adapter must reject before forwarding to a sink
      let keywordCalled = false;
      const mockSink = {
        addDomain() { return this; },
        addDomainKeyword() {
          keywordCalled = true;
          return this;
        }
      };
      expect(() => Reflect.apply(surgeRuleset(['DOMAIN,keep.example', line]), undefined, [mockSink])).toThrow(TypeError);
      expect(keywordCalled).toEqual(false);
    }

    // Valid keyword behavior remains preserved across domainset and ruleset outputs
    const ir = new RuleSet()
      .ingest(surgeRuleset(['DOMAIN,bad-ad.example.com', 'DOMAIN,keep.example', 'DOMAIN-KEYWORD,bad-ad']))
      .compile();
    expect(ir.domainKeywords).toEqual(['bad-ad']);
    expect(surge.domainset(ir).content).toEqual('keep.example\nbad-ad.example.com\n');
    expect(surge.ruleset(ir).content).toEqual('DOMAIN,keep.example\nDOMAIN-KEYWORD,bad-ad\n');
  });
});
