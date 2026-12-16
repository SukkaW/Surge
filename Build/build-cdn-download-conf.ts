import path from 'node:path';
import { RuleSet } from 'split-tunnel';
import { surgeDomainset } from './lib/ingest-surge';
import { readFileIntoProcessedArray, fetchRemoteTextByLine } from './lib/fetch-text-by-line';
import { SpanCategory, task } from './trace';
import { SHARED_DESCRIPTION } from './constants/description';
import { SOURCE_DIR } from './constants/dir';
import { output } from './lib/rules/output';
import { CRASHLYTICS_WHITELIST } from './constants/reject-data-source';
import { HostnameTrie } from 'hntrie';
import { $$fetch } from './lib/fetch-retry';
import { fastUri } from 'fast-uri';

const cdnDomainSetPromise = readFileIntoProcessedArray(path.join(SOURCE_DIR, 'domainset/cdn.conf'));
const downloadDomainSetPromise = readFileIntoProcessedArray(path.join(SOURCE_DIR, 'domainset/download.conf'));
const steamDomainSetPromise = readFileIntoProcessedArray(path.join(SOURCE_DIR, 'domainset/game-download.conf'));

export const buildCdnDownloadConf = task(require.main === module, __filename)(async (span) => {
  const [
    S3OSSDomains,
    IPFSDomains,
    cdnDomainsList,
    downloadDomainSet,
    steamDomainSet
  ] = await Promise.all([
    span.traceChild('download public suffix list for s3', SpanCategory.Network).traceAsyncFn(
      async () => {
        const trie = new HostnameTrie();

        for await (const line of await fetchRemoteTextByLine('https://publicsuffix.org/list/public_suffix_list.dat', true)) {
          trie.add(line);
        }

        /**
         * Extract OSS domain from publicsuffix list
         */
        const S3OSSDomains: string[] = [];

        trie.find('.amazonaws.com').forEach((line: string) => {
          if (
            (line.startsWith('s3-') || line.startsWith('s3.'))
            && !line.includes('cn-')
          ) {
            S3OSSDomains.push('.' + line);
          }
        });
        trie.find('.scw.cloud').forEach((line: string) => {
          if (
            (line.startsWith('s3-') || line.startsWith('s3.'))
          // && !line.includes('cn-')
          ) {
            S3OSSDomains.push('.' + line);
          }
        });
        trie.find('sakurastorage.jp').forEach((line: string) => {
          if (
            (line.startsWith('s3-') || line.startsWith('s3.'))
          ) {
            S3OSSDomains.push('.' + line);
          }
        });

        return S3OSSDomains;
      }
    ),
    span.traceChild('load public ipfs gateway list', SpanCategory.Network).traceAsyncFn(
      async () => {
        const data = await (await $$fetch('https://cdn.jsdelivr.net/gh/ipfs/public-gateway-checker@main/gateways.json')).json();
        if (!Array.isArray(data)) {
          console.error('Invalid IPFS gateway list format');
          return [];
        }
        return data.reduce<string[]>((acc, gateway) => {
          if (typeof gateway !== 'string') {
            return acc;
          }
          const hn = fastUri.parse(gateway).host;
          if (hn) {
            acc.push(hn.trim());
          }
          return acc;
        }, []);
      }
    ),
    cdnDomainSetPromise,
    downloadDomainSetPromise,
    steamDomainSetPromise
  ]);

  // Move S3 domains to download domain set, since S3 files may be large
  const out = output(span);
  // we have whitelisted the crashlytics domain, and we also want to put it in CDN policy
  const cdn = new RuleSet()
    .ingest(surgeDomainset(cdnDomainsList))
    .ingest(surgeDomainset(CRASHLYTICS_WHITELIST))
    .addDomainSuffix(IPFSDomains);
  const download = new RuleSet()
    .ingest(surgeDomainset(downloadDomainSet))
    .ingest(surgeDomainset(S3OSSDomains))
    .ingest(surgeDomainset(steamDomainSet));

  return Promise.all([
    out('domainset/cdn').write(span.traceChildSync('build RuleIR', () => cdn.compile(), SpanCategory.Compute), {
      title: 'Sukka\'s Ruleset - CDN Domains',
      description: [
        ...SHARED_DESCRIPTION,
        '',
        'This file contains object storage and static assets CDN domains.'
      ]
    }),

    out('domainset/download').write(span.traceChildSync('build RuleIR', () => download.compile(), SpanCategory.Compute), {
      title: 'Sukka\'s Ruleset - Large Files Hosting Domains',
      description: [
        ...SHARED_DESCRIPTION,
        '',
        'This file contains domains for software updating & large file hosting.'
      ]
    })
  ]);
});
