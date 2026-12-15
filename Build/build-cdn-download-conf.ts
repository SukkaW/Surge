import path from 'node:path';
import { RuleBuilder } from 'split-tunnel/ir';
import { ingestSurgeDomainset } from 'split-tunnel/ingest/surge';
import { readFileIntoProcessedArray, fetchRemoteTextByLine } from './lib/fetch-text-by-line';
import { SpanCategory, task } from './trace';
import { SHARED_DESCRIPTION } from './constants/description';
import { appendArrayInPlace } from 'foxts/append-array-in-place';
import { SOURCE_DIR } from './constants/dir';
import { writeDomainset } from './lib/rules/output';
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
  appendArrayInPlace(downloadDomainSet, S3OSSDomains);
  appendArrayInPlace(downloadDomainSet, steamDomainSet);

  // we have whitelisted the crashlytics domain, and we also want to put it in CDN policy
  appendArrayInPlace(cdnDomainsList, CRASHLYTICS_WHITELIST);

  const cdnBuilder = new RuleBuilder();
  ingestSurgeDomainset(cdnBuilder, cdnDomainsList);
  cdnBuilder.bulkAddDomainSuffix(IPFSDomains);

  const downloadBuilder = new RuleBuilder();
  ingestSurgeDomainset(downloadBuilder, downloadDomainSet);

  return Promise.all([
    writeDomainset(span, 'cdn', cdnBuilder, {
      title: 'Sukka\'s Ruleset - CDN Domains',
      description: [
        ...SHARED_DESCRIPTION,
        '',
        'This file contains object storage and static assets CDN domains.'
      ]
    }),

    writeDomainset(span, 'download', downloadBuilder, {
      title: 'Sukka\'s Ruleset - Large Files Hosting Domains',
      description: [
        ...SHARED_DESCRIPTION,
        '',
        'This file contains domains for software updating & large file hosting.'
      ]
    })
  ]);
});
