import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { createCompareSource, fileEqualWithCommentComparator } from 'foxts/compare-source';
import { fastStringArrayJoin } from 'foxts/fast-string-array-join';
import { extractContentHashFromFile } from './internal/content-hash.ts';
import { compareChannel, writeFileChannel } from './internal/trace.ts';
import type { Artifact } from './types.ts';

export type WriteFileStatus = 'created' | 'updated' | 'unchanged' | 'skipped';

export interface WriteFileResult {
  readonly filePath: string,
  readonly status: WriteFileStatus
}

const fileEqual = createCompareSource(fileEqualWithCommentComparator);

function readFileByLine(filePath: string): AsyncIterable<string> {
  return readline.createInterface({
    input: fs.createReadStream(filePath),
    crlfDelay: Infinity
  });
}

function trimTrailingEmptyLine(lines: readonly string[]): string[] {
  // readline omits a trailing empty line; drop any trailing '' without mutating the caller's array
  if (lines.length > 0 && lines.at(-1) === '') {
    return lines.slice(0, -1);
  }
  return lines as string[];
}

type CompareOutcome = 'missing' | 'equal' | 'changed';

async function traceCompare(filePath: string, fn: () => Promise<CompareOutcome>): Promise<CompareOutcome> {
  if (compareChannel.hasSubscribers) {
    return compareChannel.tracePromise(fn, { filePath });
  }
  return fn();
}

async function writeTextToFile(content: string, filePath: string): Promise<void> {
  const runWrite = async (): Promise<void> => {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      await fsp.mkdir(dir, { recursive: true });
    }
    await fsp.writeFile(filePath, content, 'utf8');
  };

  if (writeFileChannel.hasSubscribers) {
    await writeFileChannel.tracePromise(runWrite, { filePath });
    return;
  }
  await runWrite();
}

async function isFileContentEqual(filePath: string, content: string): Promise<boolean> {
  const expectedBuf = Buffer.from(content, 'utf8');
  const stat = await fsp.stat(filePath);
  if (stat.size !== expectedBuf.byteLength) {
    return false;
  }
  const existingBuf = await fsp.readFile(filePath);
  return expectedBuf.equals(existingBuf);
}

/**
 * Persist an emitted {@link Artifact} to disk only when its stable identity or bytes changed:
 * - Null content artifacts are skipped without writing or deleting.
 * - Bannered outputs (`contentHash !== null`) compare the 8 KiB file head hash,
 *   falling back to comment-ignoring line comparison only for legacy hashless files.
 * - Bannerless outputs (`contentHash === null`) compare exact UTF-8 bytes.
 */
export async function writeFile(filePath: string, artifact: Artifact): Promise<WriteFileResult> {
  if (artifact.content === null) {
    return { filePath, status: 'skipped' };
  }

  const { content, contentHash } = artifact;
  const outcome = await traceCompare(filePath, async (): Promise<CompareOutcome> => {
    if (!fs.existsSync(filePath)) {
      return 'missing';
    }

    if (contentHash !== null) {
      const previousHash = await extractContentHashFromFile(filePath);
      if (previousHash !== null) {
        return previousHash === contentHash ? 'equal' : 'changed';
      }
      return (await fileEqual(trimTrailingEmptyLine(content.split('\n')), readFileByLine(filePath))) ? 'equal' : 'changed';
    }

    return (await isFileContentEqual(filePath, content)) ? 'equal' : 'changed';
  });

  if (outcome === 'equal') {
    return { filePath, status: 'unchanged' };
  }

  await writeTextToFile(content, filePath);
  return { filePath, status: outcome === 'missing' ? 'created' : 'updated' };
}

export async function writeFileLines(filePath: string, lines: readonly string[]): Promise<void> {
  const trimmed = trimTrailingEmptyLine(lines);
  await writeTextToFile(fastStringArrayJoin(trimmed, '\n') + '\n', filePath);
}

export async function compareAndWriteFile(filePath: string, lines: readonly string[]): Promise<WriteFileResult> {
  const trimmed = trimTrailingEmptyLine(lines);
  const outcome = await traceCompare(filePath, async (): Promise<CompareOutcome> => {
    if (!fs.existsSync(filePath)) {
      return 'missing';
    }
    return (await fileEqual(trimmed, readFileByLine(filePath))) ? 'equal' : 'changed';
  });

  if (outcome === 'equal') {
    return { filePath, status: 'unchanged' };
  }

  await writeTextToFile(fastStringArrayJoin(trimmed, '\n') + '\n', filePath);
  return { filePath, status: outcome === 'missing' ? 'created' : 'updated' };
}
