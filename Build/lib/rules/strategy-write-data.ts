import path from 'node:path';
import { isMainThread } from 'node:worker_threads';
import type { RuleIR } from 'split-tunnel/ir';
import { writeRuleIR } from 'split-tunnel/writer';
import { not } from 'foxts/guard';

import { SpanCategory } from '../../trace';
import type { Span } from '../../trace';
import { getBuildWorkerFarm } from '../build-worker-farm';
import type { BaseWriteStrategy } from '../writing-strategy/base';
import { AdGuardHome } from '../writing-strategy/adguardhome';
import { ClashClassicRuleSet, ClashDomainSet, ClashIPSet } from '../writing-strategy/clash';
import { LegacyClashPremiumClassicRuleSet } from '../writing-strategy/legacy-clash-premium';
import { SingboxSource } from '../writing-strategy/singbox';
import { SurfboardRuleSet } from '../writing-strategy/surfboard';
import { SurgeDomainSet, SurgeMitmSgmodule, SurgeRuleSet } from '../writing-strategy/surge';

/**
 * Below this many dumped domain entries, formatting + hashing + writing inline is
 * cheaper than a worker round trip (and avoids tiny outputs queueing behind big
 * jobs in the farm). Today only the reject domainsets / adguardhome outputs cross
 * this threshold.
 */
const OUTPUT_WORKER_THRESHOLD = 20000;

/**
 * Write a RuleIR snapshot into strategies. This is the extracted body
 * of FileOutput#writeToStrategies and MUST keep the exact same write order, since
 * the order of writeXxx calls determines the line order of the final output.
 */
export function writeDataToStrategies(data: RuleIR, strategies: BaseWriteStrategy[]): void {
  writeRuleIR(data, strategies.map(strategy => strategy.writer));
}

/** Where a strategy's output for a given output id lands on disk */
export function resolveStrategyOutputPath(strategy: BaseWriteStrategy, id: string): string {
  const basename = (strategy.overwriteFilename || id) + '.' + strategy.fileExtension;
  return path.join(
    strategy.outputDir,
    strategy.type
      ? path.join(strategy.type, basename)
      : basename
  );
}

/** Serializable stand-in for a strategy class instance crossing the worker boundary */
export interface StrategyDescriptor {
  name: string,
  type: string,
  outputDir: string,
  overwriteFilename: string | null
}

export function serializeStrategy(strategy: BaseWriteStrategy): StrategyDescriptor {
  return {
    name: strategy.name,
    type: strategy.type,
    outputDir: strategy.outputDir,
    overwriteFilename: strategy.overwriteFilename
  };
}

const strategyRegistry: Record<string, (d: StrategyDescriptor) => BaseWriteStrategy> = {
  'surge domainset': (d) => new SurgeDomainSet(d.outputDir),
  'surge ruleset': (d) => new SurgeRuleSet(d.type, d.outputDir),
  'surge sgmodule': (d) => new SurgeMitmSgmodule(d.overwriteFilename ?? '', d.outputDir),
  'clash domainset': (d) => new ClashDomainSet(d.outputDir),
  'clash ipcidr': (d) => new ClashIPSet(d.outputDir),
  'clash classic ruleset': (d) => new ClashClassicRuleSet(d.type, d.outputDir),
  'legacy clash premium classic ruleset': (d) => new LegacyClashPremiumClassicRuleSet(d.type as 'ip' | 'non_ip', d.outputDir),
  'surfboard for android ruleset': (d) => new SurfboardRuleSet(d.type as 'ip' | 'non_ip', d.outputDir),
  singbox: (d) => new SingboxSource(d.type as 'domainset' | 'non_ip' | 'ip', d.outputDir),
  adguardhome: (d) => new AdGuardHome(d.outputDir)
};

export function reviveStrategy(descriptor: StrategyDescriptor): BaseWriteStrategy {
  if (!(descriptor.name in strategyRegistry)) {
    throw new TypeError(`Unknown strategy "${descriptor.name}", add it to strategyRegistry before offloading it to the output worker`);
  }
  const strategy = strategyRegistry[descriptor.name](descriptor);
  if (descriptor.overwriteFilename) {
    strategy.withFilename(descriptor.overwriteFilename);
  }
  return strategy;
}

/** The payload of a single FileOutput#write offloaded to the output worker */
export interface OutputWorkerPayload {
  id: string,
  title: string,
  description: string[],
  dateMs: number,
  strategies: StrategyDescriptor[],
  data: RuleIR
}

export interface OutputRuleIROptions {
  id: string,
  title: string,
  description: string[],
  date: Date,
  data: RuleIR,
  strategies: BaseWriteStrategy[]
}

export function outputRuleIR(span: Span, options: OutputRuleIROptions): Promise<unknown> {
  const { id, title, description, date, data, strategies } = options;

  if (strategies.filter(not(false)).length === 0) {
    throw new Error('No strategies to write ' + id);
  }

  // Big outputs offload everything from punycode to the write onto a worker
  // thread: the payload crosses in a few ms (flat string arrays structured-clone
  // cheaply), the main-thread event loop stays free, and the worker writes
  // synchronously so no completion ever waits on a busy main thread.
  //
  // Only worth doing from the main thread -- tasks that already run entirely on
  // a worker (build-microsoft-cdn, build-cdn-download-conf) are not contending
  // with anything, and must not spawn a nested worker farm.
  if (isMainThread && data.domains.length >= OUTPUT_WORKER_THRESHOLD) {
    const payload: OutputWorkerPayload = {
      id,
      title,
      description,
      dateMs: date.getTime(),
      strategies: strategies.map(serializeStrategy),
      data
    };

    return span.traceWorkerChild(
      'write via output worker',
      rawSpan => getBuildWorkerFarm().writeOutput(rawSpan, payload)
    );
  }

  span.traceChildSync('write to strategies', () => writeDataToStrategies(data, strategies), SpanCategory.Compute);

  return span.traceChildAsync('output to disk', (childSpan) => {
    const promises: Array<Promise<void>> = [];

    for (let i = 0, len = strategies.length; i < len; i++) {
      const strategy = strategies[i];
      const filePath = resolveStrategyOutputPath(strategy, id);

      promises.push(
        childSpan.traceChildAsync('write ' + strategy.name, (strategySpan) => Promise.resolve(
          // Already off the main thread: block on the write instead of handing
          // the completion back through libuv.
          isMainThread
            ? strategy.output(strategySpan, title, description, date, filePath)
            : strategy.outputInWorker(strategySpan, title, description, date, filePath)
        // self time here is banner + content hash; compare / writing are traced as children
        ), SpanCategory.Compute)
      );
    }

    return Promise.all(promises);
  });
}
