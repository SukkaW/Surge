import path from 'node:path';
import { fastIpVersion } from 'foxts/fast-ip-version';
import { RuleSet } from 'split-tunnel';
import { surgeRuleset } from './lib/ingest-surge';
import { SHARED_DESCRIPTION } from './constants/description';
import { SOURCE_DIR } from './constants/dir';
import { $$fetch } from './lib/fetch-retry';
import { readFileIntoProcessedArray } from './lib/fetch-text-by-line';
import { output } from './lib/rules/output';
import { SpanCategory, task } from './trace';

const OPENAI_VOICE_IP_URL = 'https://openai.com/chatgpt-voice.json';

const localAIIPRulesetPromise = readFileIntoProcessedArray(path.join(SOURCE_DIR, 'ip/ai.conf'));

function parseOpenAIVoiceJSON(data: unknown) {
  if (
    data === null
    || typeof data !== 'object'
    || !('prefixes' in data)
    || !Array.isArray(data.prefixes)
  ) {
    throw new TypeError('Invalid OpenAI Voice IP list: missing prefixes array');
  }

  if (!('creationTime' in data) || typeof data.creationTime !== 'string') {
    throw new TypeError('Invalid OpenAI Voice IP list: missing creationTime');
  }

  const lastUpdated = new Date(data.creationTime);
  if (Number.isNaN(lastUpdated.getTime())) {
    throw new TypeError('Invalid OpenAI Voice IP list: invalid creationTime');
  }

  const cidr4 = new Set<string>();
  const cidr6 = new Set<string>();

  for (let i = 0, len = data.prefixes.length; i < len; i++) {
    const entry = data.prefixes[i];
    if (typeof entry !== 'object' || entry == null) {
      throw new TypeError(`Invalid OpenAI Voice IP list entry at prefixes[${i}]`);
    }

    const prefixes = Object.values(entry);
    if (prefixes.length === 0) {
      continue;
    }

    for (let j = 0, prefixLen = prefixes.length; j < prefixLen; j++) {
      const prefix = prefixes[j];
      if (typeof prefix !== 'string') {
        throw new TypeError(`Invalid IP prefix at prefixes[${i}]`);
      }

      const version = fastIpVersion(prefix);
      if (version === 4) {
        cidr4.add(prefix);
      } else if (version === 6) {
        cidr6.add(prefix);
      } else {
        throw new TypeError(`Invalid IP prefix at prefixes[${i}]`);
      }
    }
  }

  return {
    cidr4: Array.from(cidr4),
    cidr6: Array.from(cidr6),
    lastUpdated
  };
}

export const buildAICIDR = task(require.main === module, __filename)(async (span) => {
  const [{ cidr4, cidr6, lastUpdated }, localRules] = await Promise.all([
    span.traceChildAsync('get OpenAI Voice IP ranges', async () => {
      const response = await $$fetch(OPENAI_VOICE_IP_URL);
      return parseOpenAIVoiceJSON(await response.json());
    }, SpanCategory.Network),
    localAIIPRulesetPromise
  ]);

  const out = output(span);
  const rules = new RuleSet().ingest(surgeRuleset(localRules));
  rules.noResolve
    .addCidr4(cidr4)
    .addCidr6(cidr6);

  return out('ip/ai').write(span.traceChildSync('build RuleIR', () => rules.compile(), SpanCategory.Compute), {
    title: 'Sukka\'s Ruleset - AI IP CIDR',
    description: [
      ...SHARED_DESCRIPTION,
      '',
      'This file contains IP ranges used by AI services, including ChatGPT Voice.'
    ],
    // date: lastUpdated, // With local source, we no longer use the upstream date for file date
    dataSources: [`${OPENAI_VOICE_IP_URL} (last updated: ${lastUpdated.toISOString()})`]
  });
});
