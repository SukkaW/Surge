import { describe, it } from 'mocha';
import { expect } from 'earl';
import { RuleSet } from 'split-tunnel';
import { emitSurgeMitmSgmodule } from './surge';

describe('emitSurgeMitmSgmodule', () => {
  it('ignores unrelated non-URL-regex columns without creating a module or counting them as unsupported', () => {
    const ir = new RuleSet()
      .addDomain('bad-ad.example.com')
      .addDomainSuffix('example.org')
      .addDomainKeyword('bad-ad')
      .addCidr('192.0.2.1')
      .addProtocol('udp')
      .addPassthrough('surge', 'AND,((DOMAIN,a.test),(PROTOCOL,UDP))')
      .compile();

    const artifact = emitSurgeMitmSgmodule(ir);
    expect(artifact).toEqual({
      content: null,
      contentHash: null,
      unsupported: {}
    });
  });

  it('derives MITM hostnames from HTTPS URL regexes while reporting empty unsupported for unrelated columns', () => {
    const ir = new RuleSet()
      .addDomain('bad-ad.example.com')
      .addDomainKeyword('bad-ad')
      .addCidr('192.0.2.1')
      .addUrlRegex([
        String.raw`^https://api\.example\.com/ads`,
        String.raw`^http://plain\.example\.com/ads`
      ])
      .compile();

    const artifact = emitSurgeMitmSgmodule(ir);
    expect(artifact.content).toEqual(
      [
        '#!name=[Sukka] Surge Reject MITM',
        '#!desc=为 URL Regex 规则组启用 MITM (size: 1)',
        '',
        '[MITM]',
        'hostname = %APPEND% api.example.com',
        ''
      ].join('\n')
    );
    expect(artifact.contentHash).toEqual(null);
    expect(artifact.unsupported).toEqual({});
  });
});
