import { fastIpVersion } from 'foxts/fast-ip-version';
import type { Artifact, HashBannerMetadata, RuleIR, RuleKind } from '../types.ts';
import { assembleArtifact } from './artifact.ts';
import { formatHashBanner } from './banner.ts';
import {
  createTargetKeywordFilter,
  emitPassthrough,
  forEachInterleavedDomain,
  recordUnsupported
} from './emit-helpers.ts';
import { emitChannel } from './trace.ts';

export interface ClashClassicalOptions {
  readonly backend: string,
  readonly dialect: string,
  readonly supportsWildcard: boolean,
  readonly supportsAsn: boolean
}

export function emitClashClassical(
  ir: RuleIR,
  metadata: HashBannerMetadata | undefined,
  options: ClashClassicalOptions
): Artifact {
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

    if (ir.protocols.length > 0) {
      // Mihomo / Clash only matches UDP/TCP: https://wiki.metacubex.one/en/config/rules/#network
      let hasUdp = false;
      let hasTcp = false;
      let unsupportedProtocols = 0;
      for (let i = 0, len = ir.protocols.length; i < len; i++) {
        const protocol = ir.protocols[i];
        if (protocol === 'UDP') {
          hasUdp = true;
        } else if (protocol === 'TCP') {
          hasTcp = true;
        } else {
          unsupportedProtocols++;
        }
      }
      if (hasUdp) {
        lines.push('NETWORK,UDP');
      }
      if (hasTcp) {
        lines.push('NETWORK,TCP');
      }
      recordUnsupported(unsupported, 'protocol', unsupportedProtocols);
    }

    if (options.supportsWildcard) {
      for (let i = 0, len = ir.domainWildcards.length; i < len; i++) {
        lines.push(`DOMAIN-WILDCARD,${ir.domainWildcards[i]}`);
      }
    } else {
      recordUnsupported(unsupported, 'domain-wildcard', ir.domainWildcards.length);
    }

    recordUnsupported(unsupported, 'user-agent', ir.userAgents.length);

    for (let i = 0, len = ir.processNames.length; i < len; i++) {
      lines.push(`PROCESS-NAME,${ir.processNames[i]}`);
    }

    for (let i = 0, len = ir.processPaths.length; i < len; i++) {
      lines.push(`PROCESS-PATH,${ir.processPaths[i]}`);
    }

    if (ir.sourceIpCidrs.length > 0) {
      let unsupportedSrcIp = 0;
      for (let i = 0, len = ir.sourceIpCidrs.length; i < len; i++) {
        const value = ir.sourceIpCidrs[i];
        const v = fastIpVersion(value);
        if (v === 4) {
          lines.push(`SRC-IP-CIDR,${value.includes('/') ? value : value + '/32'}`);
        } else if (v === 6) {
          lines.push(`SRC-IP-CIDR6,${value.includes('/') ? value : value + '/128'}`);
        } else {
          unsupportedSrcIp++;
        }
      }
      recordUnsupported(unsupported, 'src-ip-cidr', unsupportedSrcIp);
    }

    for (let i = 0, len = ir.sourcePorts.length; i < len; i++) {
      lines.push(`SRC-PORT,${ir.sourcePorts[i]}`);
    }

    for (let i = 0, len = ir.destinationPorts.length; i < len; i++) {
      lines.push(`DST-PORT,${ir.destinationPorts[i]}`);
    }

    emitPassthrough(ir.passthrough, options.dialect, lines, unsupported);
    recordUnsupported(unsupported, 'url-regex', ir.urlRegexes.length);

    // no-resolve
    for (let i = 0, len = ir.noResolve.ipv4.length; i < len; i++) {
      lines.push(`IP-CIDR,${ir.noResolve.ipv4[i]},no-resolve`);
    }
    for (let i = 0, len = ir.noResolve.ipv6.length; i < len; i++) {
      lines.push(`IP-CIDR6,${ir.noResolve.ipv6[i]},no-resolve`);
    }
    if (options.supportsAsn) {
      for (let i = 0, len = ir.noResolve.asns.length; i < len; i++) {
        lines.push(`IP-ASN,${ir.noResolve.asns[i]},no-resolve`);
      }
    } else {
      recordUnsupported(unsupported, 'ip-asn', ir.noResolve.asns.length);
    }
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
    if (options.supportsAsn) {
      for (let i = 0, len = ir.ip.asns.length; i < len; i++) {
        lines.push(`IP-ASN,${ir.ip.asns[i]}`);
      }
    } else {
      recordUnsupported(unsupported, 'ip-asn', ir.ip.asns.length);
    }
    for (let i = 0, len = ir.ip.geoips.length; i < len; i++) {
      lines.push(`GEOIP,${ir.ip.geoips[i]}`);
    }

    return assembleArtifact(
      lines,
      metadata ? (bodyLines, body) => formatHashBanner(metadata, bodyLines, body) : null,
      unsupported
    );
  }, { backend: options.backend, format: 'classical' });
}
