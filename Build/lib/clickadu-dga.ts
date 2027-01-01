/**
 * 复现 Clickadu Anti-Adblock 1.1.128-st 内联 WASM 的 url() 域名部分。
 */

import { setBit } from 'foxts/bitwise';

const HOUR = 60 * 60 * 1000;
const BUCKET = 6 * HOUR;

const BRANCH_START = Date.UTC(2026, 1, 20);
const ALTERNATING_TLD_START = Date.UTC(2026, 11, 19);
const TIME_CAP = Date.UTC(2027, 5, 18) - 1;
const COM_TLD_START = Date.UTC(2026, 6, 6);
const COM_TLD_END = Date.UTC(2026, 6, 20);

const CONSONANTS = 'bcdfghjklmnpqrstvwxz';
const VOWELS = 'aeiouy';

const BASE_FLAG = 0x40_00_00;
const UTC_MINUS_5_FLAG = 0x2_00_00_00;
const UTC_PLUS_3_OR_9_FLAG = 0x1_00_00_00;

// WASM 数据段偏移 1072：所有时区都清除基础标志。
const BUCKETS_WITHOUT_BASE_FLAG = new Set([
  82275, 82355, 82663, 82695, 82825, 82857, 82908, 82928,
  83020, 83025, 83110, 83122, 83146, 83177, 83197, 83214,
  83462, 83770, 83826
]);

// 偏移 1152：仅指定时区组清除基础标志，仍保留时区标志。
const TIMEZONE_EXCEPTIONS = new Map([
  [83652, UTC_PLUS_3_OR_9_FLAG],
  [83708, 0],
  [83752, 0],
  [83880, UTC_PLUS_3_OR_9_FLAG]
]);

// The groups are every other zone, UTC-5, and UTC+3 with UTC+9.
const TIMEZONE_GROUPS = [0, 300, -180] as const;

function createLcg(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 19 + 3617) % 100_000_007;
    return state;
  };
}

function generateWord(next: () => number, minLength: number, maxLength: number) {
  const length = (next() % (maxLength - minLength + 1)) + minLength;

  let word = '';
  let countdown = 3;
  let lastWasVowel = false;

  for (let i = 0; i < length; i++) {
    const position = i % 3;
    if (position === 0) countdown = 3;

    const value = next();
    let char = CONSONANTS[value % 20];

    if (position !== 0 && lastWasVowel) {
      lastWasVowel = true;
    } else if (value % countdown === 0) {
      char = VOWELS[value % 6];
      lastWasVowel = true;
    } else {
      lastWasVowel = false;
    }

    word += char;
    countdown--;
  }

  return word;
}

/**
 * @param timestamp Milliseconds since the epoch, not earlier than 2026-02-20
 * @param timezoneOffset Value of `Date#getTimezoneOffset()`: minutes, positive west of UTC
 */
export function getClickaduDgaDomain(timestamp: number, timezoneOffset: number): string {
  if (timestamp < BRANCH_START) {
    throw new RangeError('Clickadu DGA: only timestamps after 2026-02-20 are implemented');
  }

  let flags = 0;
  const timezoneHour = Math.floor(((720 + timezoneOffset) % 1440) / 60);
  if (timezoneHour === 17) {
    flags = UTC_MINUS_5_FLAG;
  } else if (timezoneHour === 3 || timezoneHour === 9) {
    flags = UTC_PLUS_3_OR_9_FLAG;
  }

  const rawBucket = Math.floor(timestamp / BUCKET);
  if (!BUCKETS_WITHOUT_BASE_FLAG.has(rawBucket) && TIMEZONE_EXCEPTIONS.get(rawBucket) !== flags) {
    flags = setBit(flags, BASE_FLAG);
  }

  const bucket = Math.floor(Math.min(timestamp, TIME_CAP) / BUCKET);
  const next = createLcg(setBit(bucket, flags));
  next();
  next();

  let tld = 'in';
  if (timestamp >= ALTERNATING_TLD_START) {
    if (bucket % 2 === 1) tld = 'de';
  } else if (timestamp >= COM_TLD_START && timestamp < COM_TLD_END) {
    tld = 'com';
  }
  return generateWord(next, 8, 12) + '.' + tld;
}

export function getClickaduDgaDomains(from: number, to: number): string[] {
  const domains = new Set<string>();

  // The loader shifts time back 6 hours when it detects automation, so include one earlier bucket
  const start = Math.max(BRANCH_START, (Math.floor(from / BUCKET) - 1) * BUCKET);
  for (let timestamp = start; timestamp <= to; timestamp += BUCKET) {
    for (let i = 0, len = TIMEZONE_GROUPS.length; i < len; i++) {
      domains.add(getClickaduDgaDomain(timestamp, TIMEZONE_GROUPS[i]));
    }
  }

  return Array.from(domains);
}
