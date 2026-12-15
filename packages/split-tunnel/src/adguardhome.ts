import { escapeRegexp } from 'fast-escape-regexp';
import type { Artifact, HashBannerMetadata, RuleIR, RuleKind } from './types.ts';
import { assembleArtifact } from './internal/artifact.ts';
import { resolveDescription } from './internal/banner.ts';
import type { FormattedBanner } from './internal/banner.ts';
import { calculateContentHash } from './internal/content-hash.ts';
import {
  createTargetKeywordFilter,
  emitPassthrough,
  forEachInterleavedDomain,
  recordUnsupported
} from './internal/emit-helpers.ts';
import { emitChannel } from './internal/trace.ts';

export interface AdGuardBannerMetadata extends HashBannerMetadata {
  readonly expires?: string,
  readonly license?: string,
  readonly homepage?: string
}

function formatAdGuardBanner(metadata: AdGuardBannerMetadata, body: string): FormattedBanner {
  const date = metadata.date ?? new Date();
  const description = resolveDescription(metadata.description, metadata.dataSources);
  const contentHash = calculateContentHash(
    metadata.title,
    description,
    body,
    [metadata.expires ?? '', metadata.license ?? '', metadata.homepage ?? '']
  );

  const header: string[] = [
    `! Title: ${metadata.title}`,
    '! Last modified: ' + date.toUTCString()
  ];

  if (metadata.expires) {
    header.push(`! Expires: ${metadata.expires}`);
  }
  if (metadata.license) {
    header.push(`! License: ${metadata.license}`);
  }
  if (metadata.homepage) {
    header.push(`! Homepage: ${metadata.homepage}`);
  }

  header.push(
    `! Description: ${description.join(' ')}`,
    `! ${contentHash}`,
    '!'
  );

  return {
    header,
    footer: ['! EOF'],
    contentHash
  };
}

function filter(ir: RuleIR, metadata?: AdGuardBannerMetadata): Artifact {
  return emitChannel.traceSync(() => {
    const lines: string[] = [];
    const unsupported: Partial<Record<RuleKind, number>> = {};
    const kwFilter = createTargetKeywordFilter(ir.domainKeywords);

    forEachInterleavedDomain(
      ir,
      kwFilter,
      (domain) => lines.push(`|${domain}^`),
      (suffix) => lines.push(`||${suffix}^`)
    );

    for (let i = 0, len = ir.domainKeywords.length; i < len; i++) {
      lines.push(`/${escapeRegexp(ir.domainKeywords[i], false)}/`);
    }

    recordUnsupported(unsupported, 'protocol', ir.protocols.length);

    for (let i = 0, len = ir.domainWildcards.length; i < len; i++) {
      const processed = ir.domainWildcards[i].replaceAll('?', '*');
      if (processed.startsWith('*.')) {
        lines.push(`||${processed.slice(2)}^`);
      } else {
        lines.push(`|${processed}^`);
      }
    }

    recordUnsupported(unsupported, 'user-agent', ir.userAgents.length);
    recordUnsupported(unsupported, 'process-name', ir.processNames.length);
    recordUnsupported(unsupported, 'process-path', ir.processPaths.length);
    recordUnsupported(unsupported, 'src-ip-cidr', ir.sourceIpCidrs.length);
    recordUnsupported(unsupported, 'src-port', ir.sourcePorts.length);
    recordUnsupported(unsupported, 'dst-port', ir.destinationPorts.length);
    emitPassthrough(ir.passthrough, 'adguardhome', lines, unsupported);
    recordUnsupported(unsupported, 'url-regex', ir.urlRegexes.length);

    // AdGuard Home matches resolved IPs, so no-resolve semantics cannot be represented
    recordUnsupported(unsupported, 'ip-cidr', ir.noResolve.ipv4.length);
    recordUnsupported(unsupported, 'ip-cidr6', ir.noResolve.ipv6.length);
    recordUnsupported(unsupported, 'ip-asn', ir.noResolve.asns.length + ir.ip.asns.length);
    recordUnsupported(unsupported, 'geoip', ir.noResolve.geoips.length + ir.ip.geoips.length);

    for (let i = 0, len = ir.ip.ipv4.length; i < len; i++) {
      const ipcidr = ir.ip.ipv4[i];
      if (ipcidr.endsWith('/32')) {
        lines.push(`||${ipcidr.slice(0, -3)}`);
      } else {
        lines.push(`||${ipcidr}^`);
      }
    }

    for (let i = 0, len = ir.ip.ipv6.length; i < len; i++) {
      const ipcidr = ir.ip.ipv6[i];
      if (ipcidr.endsWith('/128')) {
        lines.push(`||${ipcidr.slice(0, -4)}`);
      } else {
        lines.push(`||${ipcidr}`);
      }
    }

    return assembleArtifact(
      lines,
      metadata ? (_bodyLines, body) => formatAdGuardBanner(metadata, body) : null,
      unsupported
    );
  }, { backend: 'adguardhome', format: 'filter' });
}

export const adGuardHome = {
  filter
} as const;
