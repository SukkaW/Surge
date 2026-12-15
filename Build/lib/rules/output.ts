import { AsyncLocalStorage } from 'node:async_hooks';
import { tracingChannel } from 'node:diagnostics_channel';
import path from 'node:path';
import { isMainThread } from 'node:worker_threads';
import { isCI } from 'ci-info';
import picocolors from 'picocolors';
import { RuleBuilder } from 'split-tunnel/ir';
import type { RuleIR } from 'split-tunnel/ir';
import { writeRuleIRToFiles } from 'split-tunnel/output';
import type { OutputMetadata, OutputTarget } from 'split-tunnel/output';
import type { RuleWriter } from 'split-tunnel/writer';
import { AdGuardHomeWriter } from 'split-tunnel/writer/adguardhome';
import { ClashClassicRuleSetWriter, ClashDomainSetWriter, ClashIpSetWriter } from 'split-tunnel/writer/clash';
import { LegacyClashPremiumRuleSetWriter } from 'split-tunnel/writer/legacy-clash-premium';
import { SingboxWriter } from 'split-tunnel/writer/singbox';
import { SurfboardRuleSetWriter } from 'split-tunnel/writer/surfboard';
import { SurgeDomainSetWriter, SurgeRuleSetWriter } from 'split-tunnel/writer/surge';

import { SpanCategory } from '../../trace';
import type { Span } from '../../trace';
import { MARKER_DOMAIN } from '../../constants/description';
import {
  OUTPUT_CLASH_DIR,
  OUTPUT_LEAGCY_CLASH_PREMIUM_DIR,
  OUTPUT_MODULES_DIR,
  OUTPUT_SINGBOX_DIR,
  OUTPUT_SURFBOARD_DIR,
  OUTPUT_SURGE_DIR
} from '../../constants/dir';
import { getBuildWorkerFarm } from '../build-worker-farm';
import { SurgeMitmSgmoduleWriter } from '../writing-strategy/surge';

/**
 * Below this many dumped domain entries, formatting + hashing + writing inline is
 * cheaper than a worker round trip (and avoids tiny outputs queueing behind big
 * jobs in the farm). Today only the reject domainsets / adguardhome outputs cross
 * this threshold.
 */
const OUTPUT_WORKER_THRESHOLD = 20000;

const ADGUARD_BANNER_DEFAULTS = {
  expires: '6 hours',
  license: 'https://github.com/SukkaW/Surge/blob/master/LICENSE',
  homepage: 'https://github.com/SukkaW/Surge'
} as const;

export function seedMarker<T extends RuleWriter>(writer: T, includeSuffix = false): T {
  writer.writeDomain(MARKER_DOMAIN);
  if (includeSuffix) {
    writer.writeDomainSuffix(MARKER_DOMAIN);
  }
  return writer;
}

export type WorkerOutputPreset =
  | { kind: 'domainset' }
  | { kind: 'ruleset', type: 'ip' | 'non_ip', mitmModule?: string | null }
  | { kind: 'adguardhome', outputDir: string };

/** The payload of a single rule output offloaded to the output worker */
export interface OutputWorkerPayload {
  id: string,
  title: string,
  description: string[],
  dataSources?: string[],
  dateMs: number,
  preset: WorkerOutputPreset,
  data: RuleIR
}

function buildPresetTargets(id: string, preset: WorkerOutputPreset): OutputTarget[] {
  switch (preset.kind) {
    case 'domainset':
      return [
        { writer: seedMarker(new SurgeDomainSetWriter()), filePath: path.join(OUTPUT_SURGE_DIR, 'domainset', `${id}.conf`) },
        { writer: seedMarker(new ClashDomainSetWriter()), filePath: path.join(OUTPUT_CLASH_DIR, 'domainset', `${id}.txt`) },
        { writer: seedMarker(new SingboxWriter(), true), filePath: path.join(OUTPUT_SINGBOX_DIR, 'domainset', `${id}.json`) }
      ];
    case 'ruleset': {
      const targets: OutputTarget[] = [
        { writer: seedMarker(new SurgeRuleSetWriter()), filePath: path.join(OUTPUT_SURGE_DIR, preset.type, `${id}.conf`) },
        { writer: seedMarker(new ClashClassicRuleSetWriter()), filePath: path.join(OUTPUT_CLASH_DIR, preset.type, `${id}.txt`) },
        { writer: seedMarker(new LegacyClashPremiumRuleSetWriter()), filePath: path.join(OUTPUT_LEAGCY_CLASH_PREMIUM_DIR, preset.type, `${id}.txt`) },
        { writer: seedMarker(new SurfboardRuleSetWriter()), filePath: path.join(OUTPUT_SURFBOARD_DIR, preset.type, `${id}.conf`) },
        { writer: seedMarker(new SingboxWriter(), true), filePath: path.join(OUTPUT_SINGBOX_DIR, preset.type, `${id}.json`) }
      ];
      if (preset.mitmModule) {
        targets.push({
          writer: new SurgeMitmSgmoduleWriter(),
          filePath: path.join(OUTPUT_MODULES_DIR, `${preset.mitmModule}.sgmodule`)
        });
      }
      return targets;
    }
    case 'adguardhome':
      return [
        { writer: new AdGuardHomeWriter(), filePath: path.join(preset.outputDir, `${id}.txt`) }
      ];
    default:
      throw new TypeError(`Unknown output preset: ${JSON.stringify(preset satisfies never)}`);
  }
}

// Subscribe Build/trace to split-tunnel/output's standard diagnostics_channel tracing channels
// so live spans (including accurate eventLoopUtilization samples) are recorded with zero Span code in split-tunnel.
const outputSpanAls = new AsyncLocalStorage<Span | undefined>();
const activeSpans = new WeakMap<object, Span>();

function stopSpan(ctx: object): void {
  const span = activeSpans.get(ctx);
  if (span) {
    activeSpans.delete(ctx);
    span.stop();
  }
}

function attachSyncSpanChannel<T extends object>(
  channelName: string,
  getSpanName: (ctx: T) => string,
  category?: SpanCategory
): void {
  const ch = tracingChannel<T, Span | undefined>(channelName);
  ch.start.bindStore(outputSpanAls, (ctx) => {
    const parent = outputSpanAls.getStore();
    if (!parent) return;
    const child = parent.traceChild(getSpanName(ctx), category);
    child.traceResult.sync = true;
    activeSpans.set(ctx, child);
    return child;
  });
  ch.subscribe({
    end: stopSpan
  });
}

function attachAsyncSpanChannel<T extends object>(
  channelName: string,
  getSpanName: (ctx: T) => string,
  category?: SpanCategory
): void {
  const ch = tracingChannel<T, Span | undefined>(channelName);
  ch.start.bindStore(outputSpanAls, (ctx) => {
    const parent = outputSpanAls.getStore();
    if (!parent) return;
    const child = parent.traceChild(getSpanName(ctx), category);
    activeSpans.set(ctx, child);
    return child;
  });
  ch.subscribe({
    asyncEnd: stopSpan,
    error: stopSpan
  });
}

attachSyncSpanChannel('split-tunnel:output:write-ir', () => 'write to strategies', SpanCategory.Compute);
attachAsyncSpanChannel('split-tunnel:output:files', () => 'output to disk');
attachAsyncSpanChannel<{ name: string }>('split-tunnel:output:target', ctx => 'write ' + ctx.name, SpanCategory.Compute);
attachAsyncSpanChannel<{ filePath: string }>('split-tunnel:output:compare', ctx => 'compare ' + ctx.filePath, SpanCategory.FsRead);

const writeFileTraceChannel = tracingChannel<{ filePath: string, sync: boolean }, Span | undefined>('split-tunnel:output:write');
writeFileTraceChannel.start.bindStore(outputSpanAls, (ctx) => {
  const parent = outputSpanAls.getStore();
  if (!parent) return;
  const child = parent.traceChild('writing ' + ctx.filePath, SpanCategory.FsWrite);
  if (ctx.sync) {
    child.traceResult.sync = true;
  }
  activeSpans.set(ctx, child);
  return child;
});
writeFileTraceChannel.subscribe({
  end(ctx) {
    if (ctx.sync) {
      stopSpan(ctx);
    }
  },
  asyncEnd: stopSpan,
  error: stopSpan
});

async function runWrite(
  span: Span,
  data: RuleIR,
  targets: OutputTarget[],
  metadata: OutputMetadata
): Promise<void> {
  const results = await outputSpanAls.run(span, () => writeRuleIRToFiles(
    data,
    targets,
    {
      ...metadata,
      ...ADGUARD_BANNER_DEFAULTS
    },
    {
      sync: !isMainThread,
      skipCompareWhenStatic: isCI
    }
  ));

  for (let i = 0, len = results.length; i < len; i++) {
    const result = results[i];
    if (result.status === 'created') {
      console.log(`${result.filePath} does not exists, writing...`);
    } else if (result.status === 'unchanged') {
      console.log(picocolors.gray(picocolors.dim(`same content, bail out writing: ${result.filePath}`)));
    }
  }
}

export function writePresetInWorker(span: Span, payload: OutputWorkerPayload): Promise<void> {
  return runWrite(
    span,
    payload.data,
    buildPresetTargets(payload.id, payload.preset),
    {
      title: payload.title,
      description: payload.description,
      dataSources: payload.dataSources,
      date: new Date(payload.dateMs)
    }
  );
}

function writePreset(
  parentSpan: Span,
  id: string,
  source: RuleBuilder | RuleIR,
  preset: WorkerOutputPreset,
  metadata: OutputMetadata
): Promise<unknown> {
  return parentSpan.traceChildAsync('RuleOutput#' + id, (childSpan) => {
    const data = source instanceof RuleBuilder
      ? childSpan.traceChildSync('dump domain trie', () => source.toIR(), SpanCategory.Compute)
      : source;
    const date = metadata.date ?? new Date();

    if (isMainThread && data.domains.length >= OUTPUT_WORKER_THRESHOLD) {
      const payload: OutputWorkerPayload = {
        id,
        title: metadata.title,
        description: metadata.description ? Array.from(metadata.description) : [],
        dataSources: metadata.dataSources ? Array.from(metadata.dataSources) : undefined,
        dateMs: date.getTime(),
        preset,
        data
      };

      return childSpan.traceWorkerChild(
        'write via output worker',
        rawSpan => getBuildWorkerFarm().writeOutput(rawSpan, payload)
      );
    }

    return runWrite(childSpan, data, buildPresetTargets(id, preset), { ...metadata, date });
  });
}

export function writeTargets(
  parentSpan: Span,
  id: string,
  source: RuleBuilder | RuleIR,
  targets: OutputTarget[],
  metadata: OutputMetadata
): Promise<void> {
  return parentSpan.traceChildAsync('RuleOutput#' + id, (childSpan) => {
    const data = source instanceof RuleBuilder
      ? childSpan.traceChildSync('dump domain trie', () => source.toIR(), SpanCategory.Compute)
      : source;

    return runWrite(childSpan, data, targets, metadata);
  });
}

export function writeDomainset(
  span: Span,
  id: string,
  source: RuleBuilder | RuleIR,
  metadata: OutputMetadata
): Promise<unknown> {
  return writePreset(span, id, source, { kind: 'domainset' }, metadata);
}

export function writeRuleset(
  span: Span,
  id: string,
  type: 'ip' | 'non_ip',
  source: RuleBuilder | RuleIR,
  metadata: OutputMetadata,
  mitmModule?: string | null
): Promise<unknown> {
  return writePreset(span, id, source, { kind: 'ruleset', type, mitmModule }, metadata);
}

export function writeIPList(
  span: Span,
  id: string,
  source: RuleBuilder | RuleIR,
  metadata: OutputMetadata,
  clashUseRule = true
): Promise<void> {
  return writeTargets(
    span,
    id,
    source,
    [
      { writer: seedMarker(new SurgeRuleSetWriter()), filePath: path.join(OUTPUT_SURGE_DIR, 'ip', `${id}.conf`) },
      {
        writer: clashUseRule ? seedMarker(new ClashClassicRuleSetWriter()) : new ClashIpSetWriter(),
        filePath: path.join(OUTPUT_CLASH_DIR, 'ip', `${id}.txt`)
      },
      { writer: seedMarker(new SingboxWriter(), true), filePath: path.join(OUTPUT_SINGBOX_DIR, 'ip', `${id}.json`) }
    ],
    metadata
  );
}

export function writeAdGuardHome(
  span: Span,
  id: string,
  outputDir: string,
  source: RuleBuilder | RuleIR,
  metadata: OutputMetadata
): Promise<unknown> {
  return writePreset(span, id, source, { kind: 'adguardhome', outputDir }, metadata);
}
