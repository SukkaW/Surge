import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import { fastStringArrayJoin } from 'foxts/fast-string-array-join';

const CONTENT_HASH_MARKER_START = '$content-hash-v1$:';
const CONTENT_HASH_MARKER_END = '$';

/**
 * Larger than the biggest banner (title + description + data sources);
 * if a token falls past this window, extraction returns null and callers
 * degrade cleanly to full line-by-line comparison.
 */
const FILE_HEAD_CHUNK_SIZE = 8192;

export function calculateContentHash(
  title: string,
  description: readonly string[],
  content: string[]
): string {
  const hasher = createHash('sha256');
  hasher.update(title);
  hasher.update('\0');
  hasher.update(fastStringArrayJoin(description, '\n'));
  hasher.update('\0');
  hasher.update(fastStringArrayJoin(content, '\n'));
  return CONTENT_HASH_MARKER_START + hasher.digest('base64url') + CONTENT_HASH_MARKER_END;
}

async function readFileHead(filePath: string): Promise<string> {
  let fd: fsp.FileHandle | null = null;
  try {
    fd = await fsp.open(filePath, 'r');
    const buf = Buffer.allocUnsafe(FILE_HEAD_CHUNK_SIZE);
    const { bytesRead } = await fd.read(buf, 0, FILE_HEAD_CHUNK_SIZE, 0);
    return buf.toString('utf8', 0, bytesRead);
  } finally {
    await fd?.close();
  }
}

export function extractContentHash(fileHead: string): string | null {
  const markerIndex = fileHead.indexOf(CONTENT_HASH_MARKER_START);
  if (markerIndex === -1) {
    return null;
  }

  const start = markerIndex + CONTENT_HASH_MARKER_START.length;
  const end = fileHead.indexOf(CONTENT_HASH_MARKER_END, start);
  if (end <= start) {
    return null;
  }

  if (fileHead.slice(start, end).includes('\n')) {
    return null;
  }

  return fileHead.slice(markerIndex, end + CONTENT_HASH_MARKER_END.length);
}

export async function extractContentHashFromFile(filePath: string): Promise<string | null> {
  return extractContentHash(await readFileHead(filePath));
}
