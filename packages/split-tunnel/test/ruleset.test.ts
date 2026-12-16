import { tracingChannel } from 'node:diagnostics_channel';
import { domainToASCII } from 'node:url';
import { describe, it } from 'mocha';
import { expect } from 'earl';
import { noop } from 'foxts/noop';
import { fastDomainToASCII } from '../src/fast-domain-to-ascii.ts';
import { RuleSet } from '../src/index.ts';
import type { RuleSink, RuleSource } from '../src/index.ts';
import { TRACE_CHANNELS } from '../src/trace.ts';
import type { BuildIRTraceContext } from '../src/trace.ts';

function *gen<T>(items: readonly T[]): Generator<T> {
  for (let i = 0, len = items.length; i < len; i++) {
    yield items[i];
  }
}

function makeOneShot(value: string) {
  let reads = 0;
  function *single(): Generator<string> {
    reads++;
    yield value;
  }
  return { iterable: single(), getReads: () => reads };
}

function buildOrderedFixture(reversed: boolean) {
  const domains = ['zzzz.com', 'bb.com', 'aa.com', 'z.com'];
  const suffixes = ['sub.org', 'aa.org', 'long.example.org'];
  const keywords = ['zeta', 'alpha', 'Beta'];
  const wildcards = ['*.z.test', '*.a.test'];
  const ports = ['8080', '80-81', '443', '80', '080', '8000-8080', '0', '00'];
  const asns = ['62041', '13335', '62014', '65535'];
  const protocols = ['udp', 'tcp', 'http'];
  const ipv4 = ['192.168.0.128/25', '10.0.0.1', '192.168.0.0/25'];
  const ipv6 = ['2001:db8:1::/48', 'fe80::/10', '2001:db8:0::/48'];

  const pick = <T>(arr: readonly T[]) => (reversed ? arr.slice().reverse() : arr);
  const rs = new RuleSet()
    .addDomain(pick(domains))
    .addDomainSuffix(pick(suffixes))
    .addDomainKeyword(pick(keywords))
    .addDomainWildcard(pick(wildcards))
    .addSourcePort(pick(ports))
    .addDestPort(pick(ports))
    .addProtocol(pick(protocols))
    .addCidr4(pick(ipv4))
    .addCidr6(pick(ipv6))
    .addIpAsn(pick(asns))
    .addGeoip(pick(['US', 'CN', 'JP']))
    .addPassthrough('surge', ['FIRST', 'SECOND', 'FIRST']);
  rs.noResolve
    .addCidr4(pick(ipv4))
    .addCidr6(pick(ipv6))
    .addIpAsn(pick(asns))
    .addGeoip(pick(['HK', 'TW']));
  return rs.compile();
}

describe('RuleSet compiler and lifecycle', () => {
  it('starts with an empty canonical IR with all columns present', () => {
    const ir = new RuleSet().compile();

    expect(ir).toEqual({
      domains: [],
      domainSuffixes: [],
      domainKeywords: [],
      domainWildcards: [],
      userAgents: [],
      processNames: [],
      processPaths: [],
      urlRegexes: [],
      sourceIpCidrs: [],
      sourcePorts: [],
      destinationPorts: [],
      protocols: [],
      ip: {
        ipv4: [],
        ipv6: [],
        asns: [],
        geoips: []
      },
      noResolve: {
        ipv4: [],
        ipv6: [],
        asns: [],
        geoips: []
      },
      passthrough: []
    });
  });

  it('agrees across scalar, array, set, and generator ingestion while keeping strings atomic', () => {
    const scalar = new RuleSet()
      .addDomain('a.com')
      .addDomain('b.com')
      .addDomain(null)
      .addDomainSuffix('s1.org')
      .addDomainSuffix('.s2.org')
      .addDomainSuffix(null)
      .addDomainKeyword('kw1')
      .addDomainWildcard('*.w1.test')
      .addUserAgent('curl/*')
      .addProcessName('git')
      .addProcessPath('/usr/bin/git')
      .addUrlRegex(String.raw`^https://a\.test/x`)
      .addSourceIpCidr('10.0.0.1')
      .addSourcePort(1234)
      .addSourcePort('8080')
      .addDestPort(443)
      .addDestPort('80-81')
      .addProtocol('udp')
      .addCidr('1.1.1.1')
      .addCidr('2001:db8::1')
      .addCidr('not-an-ip')
      .addCidr4('2.2.2.2')
      .addCidr6('2001:db8::2')
      .addIpAsn(13335)
      .addIpAsn('15169')
      .addGeoip('CN')
      .addPassthrough('surge', 'AND,((DOMAIN,x.com),(PROTOCOL,UDP))');
    scalar.noResolve
      .addCidr('8.8.8.8')
      .addCidr('2001:db8:1::1')
      .addCidr('invalid')
      .addCidr4('9.9.9.9')
      .addCidr6('2001:db8:1::2')
      .addIpAsn(62041)
      .addIpAsn('62014')
      .addGeoip('US');

    const fromArrays = new RuleSet()
      .addDomain(['a.com', null, 'b.com'])
      .addDomainSuffix(['s1.org', null, '.s2.org'])
      .addDomainKeyword(['kw1'])
      .addDomainWildcard(['*.w1.test'])
      .addUserAgent(['curl/*'])
      .addProcessName(['git'])
      .addProcessPath(['/usr/bin/git'])
      .addUrlRegex([String.raw`^https://a\.test/x`])
      .addSourceIpCidr(['10.0.0.1'])
      .addSourcePort([1234, '8080'])
      .addDestPort([443, '80-81'])
      .addProtocol(['udp'])
      .addCidr(['1.1.1.1', '2001:db8::1', 'not-an-ip'])
      .addCidr4(['2.2.2.2'])
      .addCidr6(['2001:db8::2'])
      .addIpAsn([13335, '15169'])
      .addGeoip(['CN'])
      .addPassthrough('surge', ['AND,((DOMAIN,x.com),(PROTOCOL,UDP))']);
    fromArrays.noResolve
      .addCidr(['8.8.8.8', '2001:db8:1::1', 'invalid'])
      .addCidr4(['9.9.9.9'])
      .addCidr6(['2001:db8:1::2'])
      .addIpAsn([62041, '62014'])
      .addGeoip(['US']);

    const fromGenerators = new RuleSet()
      .addDomain(gen(['a.com', null, 'b.com']))
      .addDomainSuffix(gen(['s1.org', null, '.s2.org']))
      .addDomainKeyword(new Set(['kw1']))
      .addDomainWildcard(gen(['*.w1.test']))
      .addUserAgent(gen(['curl/*']))
      .addProcessName(gen(['git']))
      .addProcessPath(gen(['/usr/bin/git']))
      .addUrlRegex(gen([String.raw`^https://a\.test/x`]))
      .addSourceIpCidr(gen(['10.0.0.1']))
      .addSourcePort(gen([1234, '8080']))
      .addDestPort(gen([443, '80-81']))
      .addProtocol(gen(['udp']))
      .addCidr(gen(['1.1.1.1', '2001:db8::1', 'not-an-ip']))
      .addCidr4(gen(['2.2.2.2']))
      .addCidr6(gen(['2001:db8::2']))
      .addIpAsn(gen([13335, '15169']))
      .addGeoip(gen(['CN']))
      .addPassthrough('surge', gen(['AND,((DOMAIN,x.com),(PROTOCOL,UDP))']));
    fromGenerators.noResolve
      .addCidr(gen(['8.8.8.8', '2001:db8:1::1', 'invalid']))
      .addCidr4(gen(['9.9.9.9']))
      .addCidr6(gen(['2001:db8:1::2']))
      .addIpAsn(gen([62041, '62014']))
      .addGeoip(gen(['US']));

    const irScalar = scalar.compile();
    expect(fromArrays.compile()).toEqual(irScalar);
    expect(fromGenerators.compile()).toEqual(irScalar);
    expect(irScalar.domains).toEqual(['a.com', 'b.com']);
    expect(irScalar.protocols).toEqual(['UDP']);
  });

  it('supports replayable RuleSource adapters and restricted RuleSink', () => {
    let capturedSink: RuleSink | null = null;
    const shared: RuleSource = (sink) => {
      capturedSink = sink;
      sink
        .addDomain('shared.example')
        .addDomainSuffix('shared.org')
        .addDomainKeyword('kw')
        .addDomainWildcard('*.w.org')
        .addUserAgent('ua')
        .addProcessName('proc')
        .addProcessPath('/bin/proc')
        .addUrlRegex('^https://x')
        .addSourceIpCidr('10.0.0.1')
        .addSourcePort(1000)
        .addDestPort(443)
        .addProtocol('tcp')
        .addCidr('1.1.1.1')
        .addCidr4('2.2.2.2')
        .addCidr6('2001:db8::1')
        .addIpAsn(13335)
        .addGeoip('CN')
        .addPassthrough('surge', 'FINAL,DIRECT');
      sink.noResolve
        .addCidr('8.8.8.8')
        .addCidr4('9.9.9.9')
        .addCidr6('2001:db8::2')
        .addIpAsn(15169)
        .addGeoip('US');
    };

    const a = new RuleSet().ingest(shared).addDomain('only-a.example');
    const b = new RuleSet().ingest(shared).addDomain('only-b.example');

    // RuleSink does not expose compile, clone, or ingest
    expect('compile' in capturedSink!).toEqual(false);
    expect('clone' in capturedSink!).toEqual(false);
    expect('ingest' in capturedSink!).toEqual(false);

    const irA = a.compile();
    const irB = b.compile();
    expect(irA.domains).toEqual(['only-a.example', 'shared.example']);
    expect(irB.domains).toEqual(['only-b.example', 'shared.example']);
    expect(irA.noResolve.asns).toEqual(['15169']);
    expect(irB.noResolve.asns).toEqual(['15169']);
  });

  it('consumes collectors on compile, guarding retained noResolve handles, leaked sinks, and failed finalization', () => {
    const rules = new RuleSet().addDomain('example.com');
    const retainedNoResolve = rules.noResolve;
    let leakedSink: RuleSink | null = null;
    rules.ingest((sink) => {
      leakedSink = sink;
    });

    rules.compile();

    expect(() => rules.addDomain('a.com')).toThrow(TypeError);
    expect(() => rules.addDomainSuffix('a.com')).toThrow(TypeError);
    expect(() => rules.addDomainKeyword('k')).toThrow(TypeError);
    expect(() => rules.addDomainWildcard('*')).toThrow(TypeError);
    expect(() => rules.addUserAgent('ua')).toThrow(TypeError);
    expect(() => rules.addProcessName('p')).toThrow(TypeError);
    expect(() => rules.addProcessPath('/p')).toThrow(TypeError);
    expect(() => rules.addUrlRegex('^a')).toThrow(TypeError);
    expect(() => rules.addSourceIpCidr('1.1.1.1')).toThrow(TypeError);
    expect(() => rules.addSourcePort(80)).toThrow(TypeError);
    expect(() => rules.addDestPort(443)).toThrow(TypeError);
    expect(() => rules.addProtocol('tcp')).toThrow(TypeError);
    expect(() => rules.addCidr('1.1.1.1')).toThrow(TypeError);
    expect(() => rules.addCidr4('1.1.1.1')).toThrow(TypeError);
    expect(() => rules.addCidr6('::1')).toThrow(TypeError);
    expect(() => rules.addIpAsn(1)).toThrow(TypeError);
    expect(() => rules.addGeoip('CN')).toThrow(TypeError);
    expect(() => rules.addPassthrough('surge', 'R1')).toThrow(TypeError);
    expect(() => rules.ingest(noop)).toThrow(TypeError);
    expect(() => rules.clone()).toThrow(TypeError);
    expect(() => rules.compile()).toThrow(TypeError);

    expect(() => retainedNoResolve.addCidr('1.1.1.1')).toThrow(TypeError);
    expect(() => retainedNoResolve.addCidr4('1.1.1.1')).toThrow(TypeError);
    expect(() => retainedNoResolve.addCidr6('::1')).toThrow(TypeError);
    expect(() => retainedNoResolve.addIpAsn(1)).toThrow(TypeError);
    expect(() => retainedNoResolve.addGeoip('US')).toThrow(TypeError);

    expect(() => leakedSink!.addDomain('b.com')).toThrow(TypeError);
    expect(() => leakedSink!.noResolve.addCidr('1.1.1.1')).toThrow(TypeError);

    // Failed finalization also consumes the collector
    const failing = new RuleSet().addDomain('example.com');
    const throwingIterable: Iterable<string> = {
      [Symbol.iterator]() {
        return {
          next() {
            throw new Error('boom during exclude');
          }
        };
      }
    };
    expect(() => failing.compile({ exclude: { domains: throwingIterable } })).toThrow(Error, 'boom during exclude');
    expect(() => failing.addDomain('after.com')).toThrow(TypeError);
    expect(() => failing.compile()).toThrow(TypeError);
  });

  it('isolates branches across clone() and RuleSet.from(ir) round trips', () => {
    const base = new RuleSet()
      .addDomain('base.com')
      .addDomainSuffix('base.org')
      .addCidr4('1.1.1.1')
      .addPassthrough('surge', 'R1');
    base.noResolve.addCidr4('8.8.8.8').addIpAsn(13335).addGeoip('US');

    const branch = base.clone();
    branch.addDomain('branch.com').addPassthrough('surge', 'R2');
    branch.noResolve.addCidr4('9.9.9.9');

    const baseIR = base.compile();
    const branchIR = branch.compile();

    expect(baseIR.domains).toEqual(['base.com']);
    expect(baseIR.passthrough).toEqual([{ dialect: 'surge', rule: 'R1' }]);
    expect(baseIR.noResolve.ipv4).toEqual(['8.8.8.8/32']);

    expect(branchIR.domains).toEqual(['base.com', 'branch.com']);
    expect(branchIR.passthrough).toEqual([
      { dialect: 'surge', rule: 'R1' },
      { dialect: 'surge', rule: 'R2' }
    ]);
    expect(branchIR.noResolve.ipv4).toEqual(['8.8.8.8/32', '9.9.9.9/32']);

    // Importing the same IR twice produces isolated collectors and preserves canonical rules
    const derived1 = RuleSet.from(baseIR);
    const derived2 = RuleSet.from(baseIR).addDomain('extra.com').addPassthrough('surge', 'R3');

    expect(derived1.compile()).toEqual(baseIR);
    const derived2IR = derived2.compile();
    expect(derived2IR.domains).toEqual(['base.com', 'extra.com']);
    expect(derived2IR.passthrough).toEqual([
      { dialect: 'surge', rule: 'R1' },
      { dialect: 'surge', rule: 'R3' }
    ]);
    // Original baseIR is untouched
    expect(baseIR.domains).toEqual(['base.com']);
    expect(baseIR.passthrough).toEqual([{ dialect: 'surge', rule: 'R1' }]);
  });

  it('normalizes Unicode, case, and ASCII before trie insertion and guards leading Unicode full stops', () => {
    const cases = [
      '',
      'example.com',
      'Example.COM',
      'foo.123',
      'foo.0x1',
      '123.456',
      '1.2.3.4.',
      '_dmarc.example.com',
      'sub-1.example.org',
      'xn--bcher-kva.example',
      'bücher.example',
      'invalid domain with spaces'
    ];
    for (let i = 0, len = cases.length; i < len; i++) {
      expect(fastDomainToASCII(cases[i])).toEqual(domainToASCII(cases[i]));
    }

    // Equivalent Unicode, case, and punycode spellings collapse to one canonical entry
    const dedup = new RuleSet()
      .addDomain('bücher.example')
      .addDomain('BÜCHER.EXAMPLE')
      .addDomain('xn--bcher-kva.example')
      .addDomain('invalid domain with spaces')
      .addDomain('')
      .addDomain('.should-not-promote.com')
      .addDomain('。unicode-dot.example')
      .addDomain('．fullwidth-dot.example')
      .addDomainSuffix('..double-dot.example')
      .addDomainSuffix('。unicode-dot-suffix.example')
      .addDomainSuffix('.')
      .compile();

    expect(dedup.domains).toEqual(['xn--bcher-kva.example']);
    expect(dedup.domainSuffixes).toEqual([]);

    // Parent/child dominance works in both insertion orders across Unicode and punycode
    const childFirst = new RuleSet()
      .addDomain('sub.bücher.example')
      .addDomainSuffix('XN--BCHER-KVA.EXAMPLE')
      .compile();
    const parentFirst = new RuleSet()
      .addDomainSuffix('bücher.example')
      .addDomain('sub.xn--bcher-kva.example')
      .compile();

    expect(childFirst.domains).toEqual([]);
    expect(childFirst.domainSuffixes).toEqual(['xn--bcher-kva.example']);
    expect(parentFirst).toEqual(childFirst);

    // Normalized exclusions match Unicode/case variants
    const excluded = new RuleSet()
      .addDomain('bücher.example')
      .addDomain('keep.example')
      .addDomainSuffix('sub.bücher.example')
      .compile({
        exclude: {
          domains: ['XN--BCHER-KVA.EXAMPLE', '', '。ignored.com'],
          domainSuffixes: ['.SUB.BÜCHER.EXAMPLE', '..ignored.com']
        }
      });
    expect(excluded.domains).toEqual(['keep.example']);
    expect(excluded.domainSuffixes).toEqual([]);
  });

  it('produces order-independent canonical columns while preserving passthrough order', () => {
    const forward = buildOrderedFixture(false);
    const backward = buildOrderedFixture(true);
    expect(backward).toEqual(forward);

    expect(forward.domains).toEqual(['z.com', 'aa.com', 'bb.com', 'zzzz.com']);
    expect(forward.domainSuffixes).toEqual(['aa.org', 'sub.org', 'long.example.org']);
    expect(forward.domainKeywords).toEqual(['Beta', 'alpha', 'zeta']);
    expect(forward.sourcePorts).toEqual(['0', '00', '080', '80', '443', '8080', '80-81', '8000-8080']);
    expect(forward.ip.asns).toEqual(['13335', '62014', '62041', '65535']);
    expect(forward.ip.ipv4).toEqual(['10.0.0.1/32', '192.168.0.0/24']);
    expect(forward.ip.ipv6).toEqual(['2001:db8::/47', 'fe80::/10']);
    expect(forward.noResolve.ipv4).toEqual(['10.0.0.1/32', '192.168.0.0/24']);
    expect(forward.noResolve.ipv6).toEqual(['2001:db8::/47', 'fe80::/10']);
    // Passthrough preserves exact declared order and duplicates
    expect(forward.passthrough).toEqual([
      { dialect: 'surge', rule: 'FIRST' },
      { dialect: 'surge', rule: 'SECOND' },
      { dialect: 'surge', rule: 'FIRST' }
    ]);
  });

  it('merges IPv4 and IPv6 CIDRs independently without crossing resolution modes, families, or source/destination roles', () => {
    const rs = new RuleSet()
      .addSourceIpCidr(['192.168.0.0/25', '192.168.0.128/25'])
      .addCidr4(['192.168.0.0/25', '192.168.0.128/25', '10.0.0.1'])
      .addCidr6(['2001:db8::/32', '2001:db8:1::/48', '2001:db8::1']);
    rs.noResolve
      .addCidr4(['192.168.0.0/25', '10.0.0.1', '10.0.0.1/32'])
      .addCidr6(['2001:db8:1::/48', '2001:db8:0::/48']);

    const ir = rs.compile();
    expect(ir.sourceIpCidrs).toEqual(['192.168.0.0/25', '192.168.0.128/25']);
    expect(ir.ip.ipv4).toEqual(['10.0.0.1/32', '192.168.0.0/24']);
    expect(ir.ip.ipv6).toEqual(['2001:db8::/32']);
    expect(ir.noResolve.ipv4).toEqual(['10.0.0.1/32', '192.168.0.0/25']);
    expect(ir.noResolve.ipv6).toEqual(['2001:db8::/47']);
  });

  it('implements all six coverage cases, whitelist vs coverage at apex, child exceptions, and keyword coverage', () => {
    // 1. Exact candidate vs Exact coverage -> remove
    expect(
      new RuleSet().addDomain('example.com').compile({ coveredBy: [{ domains: ['example.com'] }] }).domains
    ).toEqual([]);

    // 2. Exact candidate vs Suffix coverage -> remove
    expect(
      new RuleSet().addDomain('example.com').compile({ coveredBy: [{ domainSuffixes: ['example.com'] }] }).domains
    ).toEqual([]);

    // 3. Exact child vs Suffix coverage -> remove
    expect(
      new RuleSet().addDomain('cdn.example.com').compile({ coveredBy: [{ domainSuffixes: ['example.com'] }] }).domains
    ).toEqual([]);

    // 4. Suffix candidate vs Exact coverage -> KEEP (must not replay trie whitelist!)
    expect(
      new RuleSet().addDomainSuffix('example.com').compile({ coveredBy: [{ domains: ['example.com'] }] }).domainSuffixes
    ).toEqual(['example.com']);

    // 5. Suffix child vs Suffix coverage -> remove
    expect(
      new RuleSet().addDomainSuffix('cdn.example.com').compile({ coveredBy: [{ domainSuffixes: ['example.com'] }] }).domainSuffixes
    ).toEqual([]);

    // 6. Suffix parent vs Suffix child coverage -> KEEP
    expect(
      new RuleSet().addDomainSuffix('example.com').compile({ coveredBy: [{ domainSuffixes: ['cdn.example.com'] }] }).domainSuffixes
    ).toEqual(['example.com']);

    // Whitelist vs coverage at same apex: whitelist removes suffix at apex, coverage does not
    expect(
      new RuleSet().addDomainSuffix('example.com').compile({ exclude: { domains: ['example.com'] } }).domainSuffixes
    ).toEqual([]);

    // Child exception cannot carve into broader surviving suffix
    expect(
      new RuleSet().addDomainSuffix('example.com').compile({ exclude: { domains: ['sub.example.com'] } }).domainSuffixes
    ).toEqual(['example.com']);

    // Keyword whitelist filters domains, suffixes, keywords, and wildcards;
    // positive keywords stay in IR without pruning domains or wildcards.
    const withKeywords = new RuleSet()
      .addDomain(['bad-ad.example.com', 'white.example.com', 'keep.example.com'])
      .addDomainSuffix(['bad-ad.org', 'white.org'])
      .addDomainKeyword(['bad-ad', 'drop-kw', 'keep-kw'])
      .addDomainWildcard(['*.bad-ad.test', '*.white.test', '*.ok.test'])
      .compile({
        exclude: { domainKeywords: ['white', 'drop-kw'] }
      });

    expect(withKeywords.domains).toEqual(['keep.example.com', 'bad-ad.example.com']);
    expect(withKeywords.domainSuffixes).toEqual(['bad-ad.org']);
    expect(withKeywords.domainKeywords).toEqual(['bad-ad', 'keep-kw']);
    expect(withKeywords.domainWildcards).toEqual(['*.bad-ad.test', '*.ok.test']);

    // Projected keyword coverage removes covered domains, suffixes, and keywords, but NOT wildcards
    const companion = { domainKeywords: ['bad-ad'] };
    const paired1 = new RuleSet()
      .addDomain(['bad-ad.example.com', 'keep.example.com'])
      .addDomainSuffix(['bad-ad.org', 'keep.org'])
      .addDomainKeyword(['bad-ad', 'sub-bad-ad', 'other-kw'])
      .addDomainWildcard('*.bad-ad.test')
      .compile({ coveredBy: [companion] });

    expect(paired1.domains).toEqual(['keep.example.com']);
    expect(paired1.domainSuffixes).toEqual(['keep.org']);
    expect(paired1.domainKeywords).toEqual(['other-kw']);
    expect(paired1.domainWildcards).toEqual(['*.bad-ad.test']);

    // Multiple consumers can reuse the same reference IR without consuming or mutating it
    const refIR = new RuleSet()
      .addDomain('ref.com')
      .addDomainSuffix('ref.org')
      .compile();
    const consumer1 = new RuleSet().addDomain(['ref.com', 'a.com']).compile({ coveredBy: [refIR] });
    const consumer2 = new RuleSet().addDomain(['ref.com', 'b.com']).addDomainSuffix('sub.ref.org').compile({ coveredBy: [refIR] });
    expect(consumer1.domains).toEqual(['a.com']);
    expect(consumer2.domains).toEqual(['b.com']);
    expect(consumer2.domainSuffixes).toEqual([]);
    expect(refIR.domains).toEqual(['ref.com']);

    // coveredBy rejects mutable RuleSet at runtime
    const live = new RuleSet().addDomain('live.com');
    const compiling = new RuleSet().addDomain('live.com');
    expect(() => compiling.compile({
      coveredBy: [live as unknown as typeof refIR]
    })).toThrow(TypeError);
    // Compiling collector stays consumed; referenced collector remains live
    expect(() => compiling.compile()).toThrow(TypeError);
    expect(live.compile().domains).toEqual(['live.com']);
  });

  it('rejects empty keywords across addDomainKeyword, RuleSink, exclude, and coveredBy while allowing empty collections', () => {
    // Direct addDomainKeyword across scalar, array, set, generator, and RuleSink
    const collector = new RuleSet().addDomain('keep.example');
    expect(() => collector.addDomainKeyword('')).toThrow(TypeError);
    expect(() => collector.addDomainKeyword([''])).toThrow(TypeError);
    expect(() => collector.addDomainKeyword(['valid-kw', ''])).toThrow(TypeError);
    expect(() => collector.addDomainKeyword(new Set(['']))).toThrow(TypeError);
    expect(() => collector.addDomainKeyword(new Set(['valid-kw', '']))).toThrow(TypeError);
    expect(() => collector.addDomainKeyword(gen(['']))).toThrow(TypeError);
    expect(() => collector.addDomainKeyword(gen(['valid-kw', '']))).toThrow(TypeError);
    expect(() => collector.ingest((sink) => {
      sink.addDomainKeyword('');
    })).toThrow(TypeError);
    expect(() => collector.ingest((sink) => {
      sink.addDomainKeyword(['valid-kw', '']);
    })).toThrow(TypeError);

    // Empty collections are valid no-ops and failed mixed adds must not leave partial keywords behind
    const ir = collector
      .addDomainKeyword([])
      .addDomainKeyword(new Set())
      .addDomainKeyword(gen([]))
      .compile({
        exclude: { domainKeywords: [] },
        coveredBy: [{ domainKeywords: [] }]
      });
    expect(ir.domains).toEqual(['keep.example']);
    expect(ir.domainKeywords).toEqual([]);

    // Empty keyword in exclude.domainKeywords (alone, mixed, scalar, set, generator) throws and consumes collector
    const badExcludes = ['', [''], ['valid-kw', ''], new Set(['']), gen(['valid-kw', ''])] as const;
    for (let i = 0, len = badExcludes.length; i < len; i++) {
      const rs = new RuleSet().addDomain('keep.example');
      expect(() => rs.compile({ exclude: { domainKeywords: badExcludes[i] } })).toThrow(TypeError);
      expect(() => rs.compile()).toThrow(TypeError);
    }

    // Empty keyword in coveredBy[].domainKeywords (alone and mixed) throws and consumes collector
    const badCovers = [[''], ['valid-kw', '']] as const;
    for (let i = 0, len = badCovers.length; i < len; i++) {
      const rs = new RuleSet().addDomain('keep.example');
      expect(() => rs.compile({ coveredBy: [{ domainKeywords: badCovers[i] }] })).toThrow(TypeError);
      expect(() => rs.compile()).toThrow(TypeError);
    }
  });

  it('treats scalar strings as single exclusions identically to arrays, sets, and one-shot generators', () => {
    const seed = () => new RuleSet().addDomain(['foo.com', 'a.foo.com', 'other.test', 'x.test']);

    const cases = [
      { field: 'domains' as const, value: 'foo.com', expected: ['x.test', 'a.foo.com', 'other.test'] },
      { field: 'domainSuffixes' as const, value: 'foo.com', expected: ['x.test', 'other.test'] },
      { field: 'domainKeywords' as const, value: 'foo', expected: ['x.test', 'other.test'] }
    ];

    for (let i = 0, len = cases.length; i < len; i++) {
      const { field, value, expected } = cases[i];
      const oneShot = makeOneShot(value);
      const scalarIR = seed().compile({ exclude: { [field]: value } });
      const arrayIR = seed().compile({ exclude: { [field]: [value] } });
      const setIR = seed().compile({ exclude: { [field]: new Set([value]) } });
      const genIR = seed().compile({ exclude: { [field]: oneShot.iterable } });

      expect(scalarIR.domains).toEqual(expected);
      expect(arrayIR).toEqual(scalarIR);
      expect(setIR).toEqual(scalarIR);
      expect(genIR).toEqual(scalarIR);
      expect(oneShot.getReads()).toEqual(1);
    }

    // Preserves normalized whitelist behavior on scalar exclusions
    const normalizedDomainIR = new RuleSet()
      .addDomain(['example.com', 'keep.test'])
      .compile({ exclude: { domains: 'EXAMPLE.COM' } });
    expect(normalizedDomainIR.domains).toEqual(['keep.test']);

    const normalizedSuffixIR = new RuleSet()
      .addDomain(['a.foo.com', 'foo.com', 'keep.test'])
      .compile({ exclude: { domainSuffixes: '.FOO.COM' } });
    expect(normalizedSuffixIR.domains).toEqual(['keep.test']);

    // Invalid empty scalar domain/suffix exclusions remain safe no-ops; empty scalar keyword throws
    expect(
      new RuleSet().addDomain('keep.test').compile({ exclude: { domains: '', domainSuffixes: '' } }).domains
    ).toEqual(['keep.test']);
    expect(() => new RuleSet().addDomain('keep.test').compile({ exclude: { domainKeywords: '' } })).toThrow(TypeError);
  });

  it('validates coveredBy independently of constructor identity without invoking or consuming foreign collectors', () => {
    class DistinctRuleSet {
      public compileCalled = false;
      public live = true;
      public compile() {
        this.compileCalled = true;
        this.live = false;
        return { domains: ['x.test'] };
      }
    }

    const foreignCollector = new DistinctRuleSet();
    const compiling1 = new RuleSet().addDomain('x.test');
    expect(() => compiling1.compile({
      coveredBy: [foreignCollector as never]
    })).toThrow(TypeError);
    expect(foreignCollector.compileCalled).toEqual(false);
    expect(foreignCollector.live).toEqual(true);
    expect(() => compiling1.compile()).toThrow(TypeError);

    // Brand-only collector without compile method is also rejected
    const brandedForeign = Object.defineProperty({}, Symbol.for('split-tunnel.RuleSet'), { value: true });
    const compiling2 = new RuleSet().addDomain('x.test');
    expect(() => compiling2.compile({
      coveredBy: [brandedForeign as never]
    })).toThrow(TypeError);
    expect(() => compiling2.compile()).toThrow(TypeError);

    // Non-object and non-array columns are rejected with TypeError
    const invalidEntries = [null, { domains: 'x.test' }, { domainSuffixes: 'x.test' }, { domainKeywords: 'x' }];
    for (let i = 0, len = invalidEntries.length; i < len; i++) {
      const rs = new RuleSet().addDomain('x.test');
      expect(() => rs.compile({ coveredBy: [invalidEntries[i] as never] })).toThrow(TypeError);
    }

    // Control: valid structural projections (including legitimate empty columns) work as expected
    expect(
      new RuleSet().addDomain(['x.test', 'keep.test']).compile({
        coveredBy: [{}, { domains: [], domainSuffixes: [], domainKeywords: [] }, { domains: ['x.test'] }]
      }).domains
    ).toEqual(['keep.test']);
  });

  it('emits buildIR diagnostics_channel event with ruleSet identity', () => {
    const ruleSet = new RuleSet().addDomain('trace.example');
    const seen: RuleSet[] = [];
    const ch = tracingChannel<BuildIRTraceContext>(TRACE_CHANNELS.buildIR);
    const sub = {
      start(ctx: BuildIRTraceContext) {
        seen.push(ctx.ruleSet);
      }
    };
    ch.subscribe(sub);
    try {
      ruleSet.compile();
    } finally {
      ch.unsubscribe(sub);
    }

    expect(seen).toEqual([ruleSet]);
  });
});
