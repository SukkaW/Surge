import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { createCompareSource, fileEqualWithCommentComparator } from 'foxts/compare-source';
import { fastStringArrayJoin } from 'foxts/fast-string-array-join';
import { extractContentHashFromFile } from './content-hash.ts';
import { compareChannel, writeFileChannel } from './trace.ts';

const fileEqual = createCompareSource(fileEqualWithCommentComparator);

function readFileByLine(filePath: string): AsyncIterable<string> {
  return readline.createInterface({
    input: fs.createReadStream(filePath),
    crlfDelay: Infinity
  });
}

type CompareOutcome = 'missing' | 'equal' | 'changed';

async function compareWithPreviousOutput(
  lines: string[],
  filePath: string,
  contentHash: string | null
): Promise<CompareOutcome> {
  // readline omits a trailing empty line; drop any trailing '' so comparison matches
  if (lines.length > 0 && lines.at(-1) === '') {
    lines.pop();
  }

  const check = async (): Promise<CompareOutcome> => {
    if (!fs.existsSync(filePath)) {
      return 'missing';
    }

    if (contentHash) {
      const previousHash = await extractContentHashFromFile(filePath);
      if (previousHash) {
        return previousHash === contentHash ? 'equal' : 'changed';
      }
    }

    return (await fileEqual(lines, readFileByLine(filePath))) ? 'equal' : 'changed';
  };

  if (compareChannel.hasSubscribers) {
    return compareChannel.tracePromise(check, { filePath });
  }
  return check();
}

export async function writeLinesToFile(
  lines: string[],
  filePath: string
): Promise<void> {
  const runAsync = async (): Promise<void> => {
    const body = fastStringArrayJoin(lines, '\n') + '\n';
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      await fsp.mkdir(dir, { recursive: true });
    }
    await fsp.writeFile(filePath, body, 'utf8');
  };

  if (writeFileChannel.hasSubscribers) {
    await writeFileChannel.tracePromise(runAsync, { filePath });
    return;
  }
  await runAsync();
}

export async function compareAndWriteLinesToFile(
  lines: string[],
  filePath: string,
  contentHash: string | null
): Promise<'created' | 'updated' | 'unchanged'> {
  const outcome = await compareWithPreviousOutput(lines, filePath, contentHash);
  if (outcome === 'equal') {
    return 'unchanged';
  }

  await writeLinesToFile(lines, filePath);
  return outcome === 'missing' ? 'created' : 'updated';
}
