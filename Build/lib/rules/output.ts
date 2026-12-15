import { tracingChannel } from 'node:diagnostics_channel';
import path from 'node:path';
import picocolors from 'picocolors';
import type { HashBannerMetadata, RuleIR } from 'split-tunnel';
import { adGuardHome } from 'split-tunnel/adguardhome';
import type { AdGuardBannerMetadata } from 'split-tunnel/adguardhome';
import {
  compareAndWriteFile as splitTunnelCompareAndWriteFile,
  writeFile,
  writeFileLines as splitTunnelWriteFileLines
} from 'split-tunnel/fs';
import type { WriteFileResult } from 'split-tunnel/fs';
import { legacyClashPremium } from 'split-tunnel/legacy-clash-premium';
import { mihomo } from 'split-tunnel/mihomo';
import { singBox } from 'split-tunnel/sing-box';
import { surfboard } from 'split-tunnel/surfboard';
import { surge } from 'split-tunnel/surge';
import { TRACE_CHANNELS } from 'split-tunnel/trace';
import type {
  BuildIRTraceContext,
  CompareTraceContext,
  EmitTraceContext,
  WriteFileTraceContext
} from 'split-tunnel/trace';

import { activeSpanStorage, SpanCategory } from '../../trace';
import type { Span } from '../../trace';
import {
  OUTPUT_CLASH_DIR,
  OUTPUT_LEAGCY_CLASH_PREMIUM_DIR,
  OUTPUT_MODULES_DIR,
  OUTPUT_SINGBOX_DIR,
  OUTPUT_SURFBOARD_DIR,
  OUTPUT_SURGE_DIR
} from '../../constants/dir';
import { emitSurgeMitmSgmodule } from '../writing-strategy/surge';

const ADGUARD_BANNER_DEFAULTS = {
  expires: '6 hours',
  license: 'https://github.com/SukkaW/Surge/blob/master/LICENSE',
  homepage: 'https://github.com/SukkaW/Surge'
} as const;

// Subscribe Build/trace to split-tunnel's diagnostics_channel tracing channels
// so live spans (including accurate eventLoopUtilization samples) are recorded with zero Span code in split-tunnel.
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
  ch.start.bindStore(activeSpanStorage, (ctx) => {
    const parent = activeSpanStorage.getStore();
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
  ch.start.bindStore(activeSpanStorage, (ctx) => {
    const parent = activeSpanStorage.getStore();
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

attachSyncSpanChannel<BuildIRTraceContext>(
  TRACE_CHANNELS.buildIR,
  () => 'build RuleIR',
  SpanCategory.Compute
);
attachSyncSpanChannel<EmitTraceContext>(
  TRACE_CHANNELS.emit,
  ctx => `emit ${ctx.backend}/${ctx.format}`,
  SpanCategory.Compute
);
attachAsyncSpanChannel<CompareTraceContext>(
  TRACE_CHANNELS.compare,
  ctx => 'compare ' + ctx.filePath,
  SpanCategory.FsRead
);
attachAsyncSpanChannel<WriteFileTraceContext>(
  TRACE_CHANNELS.write,
  ctx => 'writing ' + ctx.filePath,
  SpanCategory.FsWrite
);

export function logWriteResult(result: WriteFileResult): void {
  if (result.status === 'created') {
    console.log(`${result.filePath} does not exists, writing...`);
  } else if (result.status === 'unchanged') {
    console.log(picocolors.gray(picocolors.dim(`same content, bail out writing: ${result.filePath}`)));
  }
}

export function logWriteResults(results: readonly WriteFileResult[]): void {
  for (let i = 0, len = results.length; i < len; i++) {
    logWriteResult(results[i]);
  }
}

export async function compareAndWriteFile(span: Span, lines: readonly string[], filePath: string): Promise<void> {
  const result = await activeSpanStorage.run(span, () => splitTunnelCompareAndWriteFile(filePath, lines));
  logWriteResult(result);
}

export function writeFileLines(span: Span, lines: readonly string[], filePath: string): Promise<void> {
  return activeSpanStorage.run(span, () => splitTunnelWriteFileLines(filePath, lines));
}

function materializeMetadata(metadata: HashBannerMetadata): HashBannerMetadata {
  return {
    title: metadata.title,
    description: metadata.description,
    dataSources: metadata.dataSources ? Array.from(metadata.dataSources) : undefined,
    date: metadata.date ?? new Date()
  };
}

export type DomainsetLogicalPath = `domainset/${string}`;
export type NonIpLogicalPath = `non_ip/${string}`;
export type IpLogicalPath = `ip/${string}`;
export type LogicalPath = DomainsetLogicalPath | NonIpLogicalPath | IpLogicalPath;

export interface NonIpOutputOptions {
  readonly mitmModule?: string | null
}

export interface IpOutputOptions {
  readonly preset?: 'ipcidr' | 'classical'
}

export interface ThreeTargetPaths {
  readonly surge: string,
  readonly mihomo: string,
  readonly singBox: string
}

export interface FiveTargetPaths extends ThreeTargetPaths {
  readonly legacyClashPremium: string,
  readonly surfboard: string
}

export interface NonIpTargetPaths extends FiveTargetPaths {
  readonly mitmModule?: string
}

export interface OutputDestination<TPaths> {
  readonly paths: TPaths,
  write(ir: RuleIR, metadata: HashBannerMetadata): Promise<WriteFileResult[]>
}

export interface OutputResolver {
  (logicalPath: DomainsetLogicalPath): OutputDestination<ThreeTargetPaths>,
  (logicalPath: NonIpLogicalPath, options?: NonIpOutputOptions): OutputDestination<NonIpTargetPaths>,
  (logicalPath: IpLogicalPath, options: { readonly preset: 'ipcidr' | 'classical' }): OutputDestination<ThreeTargetPaths>,
  (logicalPath: IpLogicalPath): OutputDestination<FiveTargetPaths>
}

export function output(span: Span, baseDir?: string): OutputResolver {
  const surgeDir = baseDir ? path.join(baseDir, 'List') : OUTPUT_SURGE_DIR;
  const clashDir = baseDir ? path.join(baseDir, 'Clash') : OUTPUT_CLASH_DIR;
  const legacyClashDir = baseDir ? path.join(baseDir, 'LegacyClashPremium') : OUTPUT_LEAGCY_CLASH_PREMIUM_DIR;
  const surfboardDir = baseDir ? path.join(baseDir, 'Surfboard') : OUTPUT_SURFBOARD_DIR;
  const singboxDir = baseDir ? path.join(baseDir, 'sing-box') : OUTPUT_SINGBOX_DIR;
  const modulesDir = baseDir ? path.join(baseDir, 'Modules') : OUTPUT_MODULES_DIR;

  function resolve(logicalPath: DomainsetLogicalPath): OutputDestination<ThreeTargetPaths>;
  function resolve(logicalPath: NonIpLogicalPath, options?: NonIpOutputOptions): OutputDestination<NonIpTargetPaths>;
  function resolve(logicalPath: IpLogicalPath, options: { readonly preset: 'ipcidr' | 'classical' }): OutputDestination<ThreeTargetPaths>;
  function resolve(logicalPath: IpLogicalPath): OutputDestination<FiveTargetPaths>;
  function resolve(
    logicalPath: LogicalPath,
    options?: NonIpOutputOptions | IpOutputOptions
  ): OutputDestination<ThreeTargetPaths | FiveTargetPaths | NonIpTargetPaths> {
    if (logicalPath.startsWith('domainset/')) {
      const paths: ThreeTargetPaths = {
        surge: path.join(surgeDir, `${logicalPath}.conf`),
        mihomo: path.join(clashDir, `${logicalPath}.txt`),
        singBox: path.join(singboxDir, `${logicalPath}.json`)
      };
      return {
        paths,
        write(ir: RuleIR, metadata: HashBannerMetadata): Promise<WriteFileResult[]> {
          return span.traceChildAsync('RuleOutput#' + logicalPath, async () => {
            const meta = materializeMetadata(metadata);
            const results = await Promise.all([
              writeFile(paths.surge, surge.domainset(ir, meta)),
              writeFile(paths.mihomo, mihomo.domainset(ir, meta)),
              writeFile(paths.singBox, singBox.ruleset(ir))
            ]);
            logWriteResults(results);
            return results;
          });
        }
      };
    }

    if (options && 'preset' in options && options.preset && logicalPath.startsWith('ip/')) {
      const preset = options.preset;
      const paths: ThreeTargetPaths = {
        surge: path.join(surgeDir, `${logicalPath}.conf`),
        mihomo: path.join(clashDir, `${logicalPath}.txt`),
        singBox: path.join(singboxDir, `${logicalPath}.json`)
      };
      return {
        paths,
        write(ir: RuleIR, metadata: HashBannerMetadata): Promise<WriteFileResult[]> {
          return span.traceChildAsync('RuleOutput#' + logicalPath, async () => {
            const meta = materializeMetadata(metadata);
            const mihomoArtifact = preset === 'ipcidr'
              ? mihomo.ipcidr(ir, meta)
              : mihomo.classical(ir, meta);
            const results = await Promise.all([
              writeFile(paths.surge, surge.ruleset(ir, meta)),
              writeFile(paths.mihomo, mihomoArtifact),
              writeFile(paths.singBox, singBox.ruleset(ir))
            ]);
            logWriteResults(results);
            return results;
          });
        }
      };
    }

    const mitmModule = options && 'mitmModule' in options && options.mitmModule
      ? path.join(modulesDir, `${options.mitmModule}.sgmodule`)
      : undefined;

    const paths: NonIpTargetPaths = mitmModule
      ? {
        surge: path.join(surgeDir, `${logicalPath}.conf`),
        mihomo: path.join(clashDir, `${logicalPath}.txt`),
        legacyClashPremium: path.join(legacyClashDir, `${logicalPath}.txt`),
        surfboard: path.join(surfboardDir, `${logicalPath}.conf`),
        singBox: path.join(singboxDir, `${logicalPath}.json`),
        mitmModule
      }
      : {
        surge: path.join(surgeDir, `${logicalPath}.conf`),
        mihomo: path.join(clashDir, `${logicalPath}.txt`),
        legacyClashPremium: path.join(legacyClashDir, `${logicalPath}.txt`),
        surfboard: path.join(surfboardDir, `${logicalPath}.conf`),
        singBox: path.join(singboxDir, `${logicalPath}.json`)
      };

    return {
      paths,
      write(ir: RuleIR, metadata: HashBannerMetadata): Promise<WriteFileResult[]> {
        return span.traceChildAsync('RuleOutput#' + logicalPath, async () => {
          const meta = materializeMetadata(metadata);
          const writes: Array<Promise<WriteFileResult>> = [
            writeFile(paths.surge, surge.ruleset(ir, meta)),
            writeFile(paths.mihomo, mihomo.classical(ir, meta)),
            writeFile(paths.legacyClashPremium, legacyClashPremium.classical(ir, meta)),
            writeFile(paths.surfboard, surfboard.ruleset(ir, meta)),
            writeFile(paths.singBox, singBox.ruleset(ir))
          ];
          if (paths.mitmModule) {
            writes.push(writeFile(paths.mitmModule, emitSurgeMitmSgmodule(ir)));
          }
          const results = await Promise.all(writes);
          logWriteResults(results);
          return results;
        });
      }
    };
  }

  return resolve;
}

export function writeAdGuardHome(
  span: Span,
  id: string,
  outputDir: string,
  ir: RuleIR,
  metadata: AdGuardBannerMetadata
): Promise<WriteFileResult> {
  return span.traceChildAsync('RuleOutput#' + id, async () => {
    const result = await writeFile(
      path.join(outputDir, `${id}.txt`),
      adGuardHome.filter(ir, { ...ADGUARD_BANNER_DEFAULTS, ...metadata })
    );
    logWriteResult(result);
    return result;
  });
}
