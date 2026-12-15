import { appendArrayInPlace } from 'foxts/append-array-in-place';
import type { HashBannerMetadata } from '../types.ts';
import { compareCodeUnit } from './compare.ts';
import { calculateContentHash } from './content-hash.ts';

export interface FormattedBanner {
  readonly header: readonly string[],
  readonly footer: readonly string[],
  readonly contentHash: string | null
}

export function resolveDescription(
  description?: readonly string[],
  dataSources?: Iterable<string>
): string[] {
  const resolved = description ? Array.from(description) : [];

  if (dataSources) {
    const sources = Array.from(new Set(dataSources)).sort(compareCodeUnit);
    if (sources.length > 0) {
      resolved.push('', 'This file contains data from:');
      appendArrayInPlace(resolved, sources.map(source => `  - ${source}`));
    }
  }

  return resolved;
}

export function formatHashBanner(
  metadata: HashBannerMetadata,
  lines: readonly string[],
  body: string
): FormattedBanner {
  const date = metadata.date ?? new Date();
  const description = resolveDescription(metadata.description, metadata.dataSources);
  const contentHash = calculateContentHash(metadata.title, description, body);
  const header: string[] = [
    '#########################################',
    `# ${metadata.title}`,
    `# Last Updated: ${date.toISOString()}`,
    `# Size: ${lines.length}`
  ];

  appendArrayInPlace(header, description.map(line => (line ? `# ${line}` : '#')));

  header.push('#', `# ${contentHash}`, '#########################################');

  return {
    header,
    footer: ['################## EOF ##################'],
    contentHash
  };
}
