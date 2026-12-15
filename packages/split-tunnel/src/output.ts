import { appendArrayInPlace } from 'foxts/append-array-in-place';
import type { RuleIR } from './ir.ts';
import { writeRuleIR } from './writer.ts';
import type { RuleOutputMetadata, RuleWriter } from './writer.ts';
import { calculateContentHash } from './output/content-hash.ts';
import { compareAndWriteLinesToFile, writeLinesToFile } from './output/fs.ts';
import { outputFilesChannel, targetChannel, writeIRChannel } from './output/trace.ts';

export interface OutputMetadata extends RuleOutputMetadata {
  dataSources?: Iterable<string>
}

export interface OutputTarget {
  writer: RuleWriter,
  filePath: string
}

export type WriteTargetStatus = 'created' | 'updated' | 'written' | 'unchanged' | 'skipped';

export interface WriteTargetResult {
  name: string,
  filePath: string,
  status: WriteTargetStatus
}

export interface WriteToFilesOptions {
  /** Use synchronous fs writes and sequential target processing (intended for worker threads). */
  sync?: boolean,
  /** Skip hashing/comparing targets whose writer emits no banner (`formatBanner` returns `null`). */
  skipCompareWhenStatic?: boolean
}

function resolveMetadata(metadata: OutputMetadata): { resolved: RuleOutputMetadata, description: string[] } {
  const description = metadata.description ? Array.from(metadata.description) : [];

  if (metadata.dataSources) {
    const sources = Array.from(new Set(metadata.dataSources)).sort();
    if (sources.length > 0) {
      description.push('', 'This file contains data from:');
      appendArrayInPlace(description, sources.map(source => `  - ${source}`));
    }
  }

  return {
    description,
    resolved: {
      title: metadata.title,
      description,
      date: metadata.date ?? new Date(),
      license: metadata.license,
      homepage: metadata.homepage,
      expires: metadata.expires
    }
  };
}

async function emitTarget(
  target: OutputTarget,
  resolved: RuleOutputMetadata,
  description: string[],
  sync: boolean,
  skipCompareWhenStatic: boolean
): Promise<WriteTargetResult> {
  const content = target.writer.toLines();
  if (!content) {
    return {
      name: target.writer.name,
      filePath: target.filePath,
      status: 'skipped'
    };
  }

  let contentHash: string | null = null;
  const getContentHash = (): string => {
    contentHash ??= calculateContentHash(resolved.title, description, content);
    return contentHash;
  };

  const formatted = target.writer.formatBanner(resolved, content, getContentHash);
  if (formatted === null) {
    if (skipCompareWhenStatic) {
      await writeLinesToFile(content, target.filePath, sync);
      return {
        name: target.writer.name,
        filePath: target.filePath,
        status: 'written'
      };
    }
    const status = await compareAndWriteLinesToFile(content, target.filePath, null, sync);
    return {
      name: target.writer.name,
      filePath: target.filePath,
      status
    };
  }

  const status = await compareAndWriteLinesToFile(formatted, target.filePath, contentHash, sync);
  return {
    name: target.writer.name,
    filePath: target.filePath,
    status
  };
}

/**
 * Fan a {@link RuleIR} out to all target writers, format each writer's banner,
 * and write changed outputs to disk.
 */
export async function writeRuleIRToFiles(
  ir: RuleIR,
  targets: readonly OutputTarget[],
  metadata: OutputMetadata,
  options?: WriteToFilesOptions
): Promise<WriteTargetResult[]> {
  if (targets.length === 0) {
    return [];
  }

  const sync = options?.sync ?? false;
  const skipCompareWhenStatic = options?.skipCompareWhenStatic ?? false;

  const writers = targets.map(target => target.writer);
  if (writeIRChannel.hasSubscribers) {
    writeIRChannel.traceSync(() => writeRuleIR(ir, writers), { targetCount: targets.length });
  } else {
    writeRuleIR(ir, writers);
  }

  const { resolved, description } = resolveMetadata(metadata);

  const runTarget = (target: OutputTarget): Promise<WriteTargetResult> => {
    if (targetChannel.hasSubscribers) {
      return targetChannel.tracePromise(
        () => emitTarget(target, resolved, description, sync, skipCompareWhenStatic),
        { name: target.writer.name, filePath: target.filePath }
      );
    }
    return emitTarget(target, resolved, description, sync, skipCompareWhenStatic);
  };

  const outputAll = async (): Promise<WriteTargetResult[]> => {
    if (sync) {
      const results: WriteTargetResult[] = [];
      for (let i = 0, len = targets.length; i < len; i++) {
        // eslint-disable-next-line no-await-in-loop -- sequential sync writes on worker threads
        results.push(await runTarget(targets[i]));
      }
      return results;
    }
    return Promise.all(targets.map(runTarget));
  };

  if (outputFilesChannel.hasSubscribers) {
    return outputFilesChannel.tracePromise(outputAll, { targetCount: targets.length, sync });
  }
  return outputAll();
}
