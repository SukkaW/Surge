import { appendArrayInPlace } from 'foxts/append-array-in-place';
import type { Artifact, HashBannerMetadata, RuleIR } from './types.ts';
import { assembleArtifact } from './internal/artifact.ts';
import { formatHashBanner } from './internal/banner.ts';
import { emitClashClassical } from './internal/clash-classical.ts';
import { forEachInterleavedDomain } from './internal/emit-helpers.ts';
import { emitChannel } from './internal/trace.ts';

export type { HashBannerMetadata };

function domainset(ir: RuleIR, metadata?: HashBannerMetadata): Artifact {
  return emitChannel.traceSync(() => {
    const lines: string[] = [];

    forEachInterleavedDomain(
      ir,
      null,
      (domain) => lines.push(domain),
      (suffix) => lines.push('+.' + suffix)
    );

    return assembleArtifact(
      lines,
      metadata ? (bodyLines, body) => formatHashBanner(metadata, bodyLines, body) : null,
      {}
    );
  }, { backend: 'mihomo', format: 'domainset' });
}

function ipcidr(ir: RuleIR, metadata?: HashBannerMetadata): Artifact {
  return emitChannel.traceSync(() => {
    const lines: string[] = [];

    appendArrayInPlace(lines, ir.noResolve.ipv4);
    appendArrayInPlace(lines, ir.noResolve.ipv6);
    appendArrayInPlace(lines, ir.ip.ipv4);
    appendArrayInPlace(lines, ir.ip.ipv6);

    return assembleArtifact(
      lines,
      metadata ? (bodyLines, body) => formatHashBanner(metadata, bodyLines, body) : null,
      {}
    );
  }, { backend: 'mihomo', format: 'ipcidr' });
}

function classical(ir: RuleIR, metadata?: HashBannerMetadata): Artifact {
  return emitClashClassical(ir, metadata, {
    backend: 'mihomo',
    dialect: 'mihomo',
    supportsWildcard: true,
    supportsAsn: true
  });
}

export const mihomo = {
  domainset,
  classical,
  ipcidr
} as const;
