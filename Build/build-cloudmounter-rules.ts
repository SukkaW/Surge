import { RuleSet } from 'split-tunnel';
import { surgeRuleset } from './lib/ingest-surge';
import { DOMAINS, PROCESS_NAMES } from '../Source/non_ip/cloudmounter';
import { SHARED_DESCRIPTION } from './constants/description';
import { SpanCategory, task } from './trace';
import { output } from './lib/rules/output';

export const buildCloudMounterRules = task(require.main === module, __filename)(async (span) => {
  // AND,((SRC-IP,192.168.1.110), (DOMAIN, example.com))

  const results = DOMAINS.flatMap(domain => PROCESS_NAMES.flatMap(process => [
    `AND,((${domain}),(PROCESS-NAME,${process}))`,
    ...[
      '10.0.0.0/8',
      // '127.0.0.0/8',
      '172.16.0.0/12',
      '192.168.0.0/16'
    ].map(cidr => `AND,((${domain}),(SRC-IP,${cidr}))`)
  ]));

  const out = output(span);
  const ir = span.traceChildSync('build RuleIR', () => new RuleSet().ingest(surgeRuleset(results)).compile(), SpanCategory.Compute);

  return out('non_ip/cloudmounter').write(ir, {
    title: 'Sukka\'s Ruleset - CloudMounter / RaiDrive',
    description: SHARED_DESCRIPTION
  });
});
