import { AsyncLocalStorage } from 'node:async_hooks';
import { tracingChannel } from 'node:diagnostics_channel';
import path from 'node:path';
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
import { SurgeMitmSgmoduleWriter } from '../writing-strategy/surge';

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
attachAsyncSpanChannel<{ filePath: string }>('split-tunnel:output:write', ctx => 'writing ' + ctx.filePath, SpanCategory.FsWrite);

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
): Promise<void> {
  return writeTargets(
    span,
    id,
    source,
    [
      { writer: seedMarker(new SurgeDomainSetWriter()), filePath: path.join(OUTPUT_SURGE_DIR, 'domainset', `${id}.conf`) },
      { writer: seedMarker(new ClashDomainSetWriter()), filePath: path.join(OUTPUT_CLASH_DIR, 'domainset', `${id}.txt`) },
      { writer: seedMarker(new SingboxWriter(), true), filePath: path.join(OUTPUT_SINGBOX_DIR, 'domainset', `${id}.json`) }
    ],
    metadata
  );
}

export function writeRuleset(
  span: Span,
  id: string,
  type: 'ip' | 'non_ip',
  source: RuleBuilder | RuleIR,
  metadata: OutputMetadata,
  mitmModule?: string | null
): Promise<void> {
  const targets: OutputTarget[] = [
    { writer: seedMarker(new SurgeRuleSetWriter()), filePath: path.join(OUTPUT_SURGE_DIR, type, `${id}.conf`) },
    { writer: seedMarker(new ClashClassicRuleSetWriter()), filePath: path.join(OUTPUT_CLASH_DIR, type, `${id}.txt`) },
    { writer: seedMarker(new LegacyClashPremiumRuleSetWriter()), filePath: path.join(OUTPUT_LEAGCY_CLASH_PREMIUM_DIR, type, `${id}.txt`) },
    { writer: seedMarker(new SurfboardRuleSetWriter()), filePath: path.join(OUTPUT_SURFBOARD_DIR, type, `${id}.conf`) },
    { writer: seedMarker(new SingboxWriter(), true), filePath: path.join(OUTPUT_SINGBOX_DIR, type, `${id}.json`) }
  ];
  if (mitmModule) {
    targets.push({
      writer: new SurgeMitmSgmoduleWriter(),
      filePath: path.join(OUTPUT_MODULES_DIR, `${mitmModule}.sgmodule`)
    });
  }
  return writeTargets(span, id, source, targets, metadata);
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
): Promise<void> {
  return writeTargets(
    span,
    id,
    source,
    [
      { writer: new AdGuardHomeWriter(), filePath: path.join(outputDir, `${id}.txt`) }
    ],
    metadata
  );
}
