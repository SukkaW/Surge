import { appendArrayInPlace } from 'foxts/append-array-in-place';
import type { RuleOutputMetadata } from '../writer.ts';

export function formatHashBanner(
  metadata: RuleOutputMetadata,
  content: string[],
  contentHash: string | null
): string[] {
  const date = metadata.date ?? new Date();
  const description = metadata.description ?? [];
  const result: string[] = [
    '#########################################',
    `# ${metadata.title}`,
    `# Last Updated: ${date.toISOString()}`,
    `# Size: ${content.length}`
  ];

  appendArrayInPlace(result, description.map(line => (line ? `# ${line}` : '#')));

  if (contentHash) {
    result.push('#', `# ${contentHash}`);
  }

  result.push('#########################################');

  appendArrayInPlace(result, content);

  result.push('################## EOF ##################');

  return result;
}
