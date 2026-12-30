import path from 'node:path';
import { createHash } from 'node:crypto';
import { RuleSet } from 'split-tunnel';
import type { Artifact, RuleIR } from 'split-tunnel';
import { fastStringArrayJoin } from 'foxts/fast-string-array-join';
import { fastStringCompare } from 'foxts/fast-string-compare';
import { DOMESTICS } from '../Source/non_ip/domestic';
import { surgeDomainset } from './lib/ingest-surge';
import { readFileIntoProcessedArray } from './lib/fetch-text-by-line';
import { SpanCategory, task } from './trace';
import { OUTPUT_INTERNAL_DIR, SOURCE_DIR } from './constants/dir';
import { logWriteResults, writeArtifact } from './lib/rules/output';

const CONTENT_HASH_MARKER_START = '$content-hash-v1$:';
const CONTENT_HASH_MARKER_END = '$';

const domesticCdnDownloadSourcePromise = readFileIntoProcessedArray(
  path.join(SOURCE_DIR, 'domainset/domestic_cdn_download.conf')
);

function compareDomain(a: string, b: string): number {
  return (a.length - b.length) || fastStringCompare(a, b);
}

function ingestHeavyDomesticDomains(ruleSet: RuleSet, heavyDomains: readonly string[]): void {
  for (let i = 0, len = heavyDomains.length; i < len; i++) {
    const entry = heavyDomains[i];
    if (entry.includes('*') || entry.includes('?')) {
      throw new TypeError(`Wildcard domain is not supported in domestic_cdn_download: ${entry}`);
    }

    const prefix = entry[0];
    if (prefix === '$') {
      ruleSet.addDomain(entry.slice(1));
    } else if (prefix === '+') {
      ruleSet.addDomainSuffix(entry.slice(1));
    } else {
      ruleSet.addDomainSuffix(entry);
    }
  }
}

function emitPlainDomainList(ir: RuleIR, date: Date = new Date()): Artifact {
  const lines: string[] = [];
  let di = 0;
  let si = 0;
  const dLen = ir.domains.length;
  const sLen = ir.domainSuffixes.length;

  while (di < dLen && si < sLen) {
    const d = ir.domains[di];
    const s = ir.domainSuffixes[si];
    if (compareDomain(d, s) <= 0) {
      lines.push(d);
      di++;
    } else {
      lines.push(s, '*.' + s);
      si++;
    }
  }

  while (di < dLen) {
    lines.push(ir.domains[di]);
    di++;
  }
  while (si < sLen) {
    lines.push(ir.domainSuffixes[si], '*.' + ir.domainSuffixes[si]);
    si++;
  }

  if (lines.length === 0) {
    return {
      content: null,
      contentHash: null,
      unsupported: {}
    };
  }

  const body = fastStringArrayJoin(lines, '\n');
  const contentHash = CONTENT_HASH_MARKER_START
    + createHash('sha256').update(body).digest('base64url')
    + CONTENT_HASH_MARKER_END;

  const content = `# Last Updated: ${date.toISOString()}\n# ${contentHash}\n${body}\n`;

  return {
    content,
    contentHash,
    unsupported: {}
  };
}

export const buildDomesticCdnDownload = task(require.main === module, __filename)(async (span) => {
  const sourceLines = await domesticCdnDownloadSourcePromise;

  const ir = span.traceChildSync('build RuleIR', () => {
    const ruleSet = new RuleSet().ingest(surgeDomainset(sourceLines));

    const vendors = Object.values(DOMESTICS);
    for (let i = 0, len = vendors.length; i < len; i++) {
      const { cdn_download_domains, cdn_download_domains_global } = vendors[i];
      if (cdn_download_domains?.length) {
        ingestHeavyDomesticDomains(ruleSet, cdn_download_domains);
      }
      if (cdn_download_domains_global?.length) {
        ingestHeavyDomesticDomains(ruleSet, cdn_download_domains_global);
      }
    }

    return ruleSet.compile();
  }, SpanCategory.Compute);

  const artifact = span.traceChildSync('emit plain domain list', () => emitPlainDomainList(ir), SpanCategory.Compute);
  const result = await writeArtifact(
    span,
    path.join(OUTPUT_INTERNAL_DIR, 'domestic_cdn_download.txt'),
    artifact
  );
  logWriteResults([result]);
  return result;
});
