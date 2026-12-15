import type { Artifact, HashBannerMetadata, RuleIR, RuleKind } from './types.ts';
import { assembleArtifact } from './internal/artifact.ts';
import { formatHashBanner } from './internal/banner.ts';
import {
  createTargetKeywordFilter,
  emitPassthrough,
  forEachInterleavedDomain,
  recordUnsupported
} from './internal/emit-helpers.ts';
import { emitChannel } from './internal/trace.ts';

export type { HashBannerMetadata };

function ruleset(ir: RuleIR, metadata?: HashBannerMetadata): Artifact {
  return emitChannel.traceSync(() => {
    const lines: string[] = [];
    const unsupported: Partial<Record<RuleKind, number>> = {};
    const kwFilter = createTargetKeywordFilter(ir.domainKeywords);

    forEachInterleavedDomain(
      ir,
      kwFilter,
      (domain) => lines.push('DOMAIN,' + domain),
      (suffix) => lines.push('DOMAIN-SUFFIX,' + suffix)
    );

    for (let i = 0, len = ir.domainKeywords.length; i < len; i++) {
      lines.push(`DOMAIN-KEYWORD,${ir.domainKeywords[i]}`);
    }
    for (let i = 0, len = ir.protocols.length; i < len; i++) {
      lines.push(`PROTOCOL,${ir.protocols[i]}`);
    }

    recordUnsupported(unsupported, 'domain-wildcard', ir.domainWildcards.length);
    recordUnsupported(unsupported, 'user-agent', ir.userAgents.length);

    for (let i = 0, len = ir.processNames.length; i < len; i++) {
      lines.push(`PROCESS-NAME,${ir.processNames[i]}`);
    }
    for (let i = 0, len = ir.processPaths.length; i < len; i++) {
      lines.push(`PROCESS-NAME,${ir.processPaths[i]}`);
    }
    for (let i = 0, len = ir.sourceIpCidrs.length; i < len; i++) {
      lines.push(`SRC-IP,${ir.sourceIpCidrs[i]}`);
    }
    // https://getsurfboard.com/docs/profile-format/rule/misc
    for (let i = 0, len = ir.sourcePorts.length; i < len; i++) {
      lines.push(`IN-PORT,${ir.sourcePorts[i]}`);
    }
    for (let i = 0, len = ir.destinationPorts.length; i < len; i++) {
      lines.push(`DEST-PORT,${ir.destinationPorts[i]}`);
    }

    emitPassthrough(ir.passthrough, 'surfboard', lines, unsupported);
    recordUnsupported(unsupported, 'url-regex', ir.urlRegexes.length);

    // no-resolve
    for (let i = 0, len = ir.noResolve.ipv4.length; i < len; i++) {
      lines.push(`IP-CIDR,${ir.noResolve.ipv4[i]},no-resolve`);
    }
    for (let i = 0, len = ir.noResolve.ipv6.length; i < len; i++) {
      lines.push(`IP-CIDR6,${ir.noResolve.ipv6[i]},no-resolve`);
    }
    recordUnsupported(unsupported, 'ip-asn', ir.noResolve.asns.length);
    for (let i = 0, len = ir.noResolve.geoips.length; i < len; i++) {
      lines.push(`GEOIP,${ir.noResolve.geoips[i]},no-resolve`);
    }

    // triggers DNS resolution
    for (let i = 0, len = ir.ip.ipv4.length; i < len; i++) {
      lines.push(`IP-CIDR,${ir.ip.ipv4[i]}`);
    }
    for (let i = 0, len = ir.ip.ipv6.length; i < len; i++) {
      lines.push(`IP-CIDR6,${ir.ip.ipv6[i]}`);
    }
    recordUnsupported(unsupported, 'ip-asn', ir.ip.asns.length);
    for (let i = 0, len = ir.ip.geoips.length; i < len; i++) {
      lines.push(`GEOIP,${ir.ip.geoips[i]}`);
    }

    return assembleArtifact(
      lines,
      metadata ? (bodyLines, body) => formatHashBanner(metadata, bodyLines, body) : null,
      unsupported
    );
  }, { backend: 'surfboard', format: 'ruleset' });
}

export const surfboard = {
  ruleset
} as const;
