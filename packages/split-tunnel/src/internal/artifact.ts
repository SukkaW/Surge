import { fastStringArrayJoin } from 'foxts/fast-string-array-join';
import type { Artifact, RuleKind } from '../types.ts';
import type { FormattedBanner } from './banner.ts';
import { emitChannel } from './trace.ts';

export function assembleArtifact(
  bodyLines: readonly string[] | null,
  formatBanner: ((lines: readonly string[], body: string) => FormattedBanner) | null,
  unsupported: Readonly<Partial<Record<RuleKind, number>>>
): Artifact {
  if (bodyLines === null) {
    return {
      content: null,
      contentHash: null,
      unsupported
    };
  }

  const body = fastStringArrayJoin(bodyLines, '\n');
  const banner = formatBanner ? formatBanner(bodyLines, body) : null;

  if (banner === null) {
    return {
      content: body + '\n',
      contentHash: null,
      unsupported
    };
  }

  const parts: string[] = [];
  if (banner.header.length > 0) {
    parts.push(fastStringArrayJoin(banner.header, '\n'));
  }
  if (bodyLines.length > 0) {
    parts.push(body);
  }
  if (banner.footer.length > 0) {
    parts.push(fastStringArrayJoin(banner.footer, '\n'));
  }

  return {
    content: fastStringArrayJoin(parts, '\n') + '\n',
    contentHash: banner.contentHash,
    unsupported
  };
}

export function traceEmit(backend: string, format: string, fn: () => Artifact): Artifact {
  if (emitChannel.hasSubscribers) {
    return emitChannel.traceSync(fn, { backend, format });
  }
  return fn();
}
