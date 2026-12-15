import { appendArrayInPlace } from 'foxts/append-array-in-place';
import type { Artifact, HashBannerMetadata, RuleIR, RuleKind } from './types.ts';
import { assembleArtifact } from './internal/artifact.ts';
import { formatHashBanner } from './internal/banner.ts';
import { emitClashClassical } from './internal/clash-classical.ts';
import {
  forEachInterleavedDomain,
  recordAllIpUnsupported,
  recordUnsupported
} from './internal/emit-helpers.ts';
import { emitChannel } from './internal/trace.ts';

export type { HashBannerMetadata };

function domainset(ir: RuleIR, metadata?: HashBannerMetadata): Artifact {
  return emitChannel.traceSync(() => {
    const lines: string[] = [];
    const unsupported: Partial<Record<RuleKind, number>> = {};

    forEachInterleavedDomain(
      ir,
      null,
      (domain) => lines.push(domain),
      (suffix) => lines.push('+.' + suffix)
    );

    recordUnsupported(unsupported, 'domain-keyword', ir.domainKeywords.length);
    recordUnsupported(unsupported, 'domain-wildcard', ir.domainWildcards.length);
    recordUnsupported(unsupported, 'user-agent', ir.userAgents.length);
    recordUnsupported(unsupported, 'process-name', ir.processNames.length);
    recordUnsupported(unsupported, 'process-path', ir.processPaths.length);
    recordUnsupported(unsupported, 'url-regex', ir.urlRegexes.length);
    recordUnsupported(unsupported, 'src-ip-cidr', ir.sourceIpCidrs.length);
    recordUnsupported(unsupported, 'src-port', ir.sourcePorts.length);
    recordUnsupported(unsupported, 'dst-port', ir.destinationPorts.length);
    recordUnsupported(unsupported, 'protocol', ir.protocols.length);
    recordUnsupported(unsupported, 'passthrough', ir.passthrough.length);
    recordAllIpUnsupported(ir, unsupported);

    return assembleArtifact(
      lines,
      metadata ? (bodyLines, body) => formatHashBanner(metadata, bodyLines, body) : null,
      unsupported
    );
  }, { backend: 'mihomo', format: 'domainset' });
}

function ipcidr(ir: RuleIR, metadata?: HashBannerMetadata): Artifact {
  return emitChannel.traceSync(() => {
    const lines: string[] = [];
    const unsupported: Partial<Record<RuleKind, number>> = {};

    appendArrayInPlace(lines, ir.noResolve.ipv4);
    appendArrayInPlace(lines, ir.noResolve.ipv6);
    appendArrayInPlace(lines, ir.ip.ipv4);
    appendArrayInPlace(lines, ir.ip.ipv6);

    recordUnsupported(unsupported, 'domain', ir.domains.length);
    recordUnsupported(unsupported, 'domain-suffix', ir.domainSuffixes.length);
    recordUnsupported(unsupported, 'domain-keyword', ir.domainKeywords.length);
    recordUnsupported(unsupported, 'domain-wildcard', ir.domainWildcards.length);
    recordUnsupported(unsupported, 'user-agent', ir.userAgents.length);
    recordUnsupported(unsupported, 'process-name', ir.processNames.length);
    recordUnsupported(unsupported, 'process-path', ir.processPaths.length);
    recordUnsupported(unsupported, 'url-regex', ir.urlRegexes.length);
    recordUnsupported(unsupported, 'src-ip-cidr', ir.sourceIpCidrs.length);
    recordUnsupported(unsupported, 'src-port', ir.sourcePorts.length);
    recordUnsupported(unsupported, 'dst-port', ir.destinationPorts.length);
    recordUnsupported(unsupported, 'protocol', ir.protocols.length);
    recordUnsupported(unsupported, 'ip-asn', ir.noResolve.asns.length + ir.ip.asns.length);
    recordUnsupported(unsupported, 'geoip', ir.noResolve.geoips.length + ir.ip.geoips.length);
    recordUnsupported(unsupported, 'passthrough', ir.passthrough.length);

    return assembleArtifact(
      lines,
      metadata ? (bodyLines, body) => formatHashBanner(metadata, bodyLines, body) : null,
      unsupported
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
