import path from 'node:path';
import { domainToASCII } from 'node:url';
import { merge as mergeCidr } from 'fast-cidr-tools';
import { createRetrieKeywordFilter as createKeywordFilter } from 'foxts/retrie';
import type { RuleIR } from 'split-tunnel';

import type { BaseWriteStrategy } from '../writing-strategy/base';
import { AdGuardHome } from '../writing-strategy/adguardhome';
import { ClashClassicRuleSet, ClashDomainSet, ClashIPSet } from '../writing-strategy/clash';
import { LegacyClashPremiumClassicRuleSet } from '../writing-strategy/legacy-clash-premium';
import { SingboxSource } from '../writing-strategy/singbox';
import { SurfboardRuleSet } from '../writing-strategy/surfboard';
import { SurgeDomainSet, SurgeMitmSgmodule, SurgeRuleSet } from '../writing-strategy/surge';

/**
 * Write a RuleIR snapshot into strategies. This is the extracted body
 * of FileOutput#writeToStrategies and MUST keep the exact same write order, since
 * the order of writeXxx calls determines the line order of the final output.
 */
export function writeDataToStrategies(data: RuleIR, strategies: BaseWriteStrategy[]): void {
  // We use both DOMAIN-KEYWORD and whitelisted keyword to whitelist DOMAIN and DOMAIN-SUFFIX
  const kwfilter = createKeywordFilter(data.domainKeywords.concat(data.whitelistKeywords));

  const strategiesLen = strategies.length;

  const domainEntries: Array<[domain: string, subdomain: boolean]> = [];
  for (let j = 0, len = data.domains.length; j < len; j++) {
    const line = data.domains[j];
    const includeSubdomain = line.charCodeAt(0) === 46; /* '.' */
    const d = domainToASCII(includeSubdomain ? line.slice(1) : line);
    if (d) domainEntries.push([d, includeSubdomain]);
  }
  domainEntries.sort((a, b) => (a[0].length - b[0].length) || (a[0] < b[0] ? -1 : (a[0] > b[0] ? 1 : 0)));
  for (let j = 0, entriesLen = domainEntries.length; j < entriesLen; j++) {
    const [domain, includeAllSubdomain] = domainEntries[j];
    if (kwfilter(domain)) {
      continue;
    }

    for (let i = 0; i < strategiesLen; i++) {
      const strategy = strategies[i];
      if (includeAllSubdomain) {
        strategy.writeDomainSuffix(domain);
      } else {
        strategy.writeDomain(domain);
      }
    }
  }

  // Now, we whitelisted out DOMAIN-KEYWORD
  const whiteKwfilter = createKeywordFilter(data.whitelistKeywords);
  const whitelistedKeywords = data.domainKeywords.filter(kw => !whiteKwfilter(kw));

  const domainKeywords = new Set(data.domainKeywords);
  const protocol = new Set(data.protocols);

  for (let i = 0; i < strategiesLen; i++) {
    const strategy = strategies[i];
    if (whitelistedKeywords.length) {
      strategy.writeDomainKeywords(domainKeywords);
    }

    if (protocol.size) {
      strategy.writeProtocols(protocol);
    }
  }

  if (data.domainWildcards.length) {
    data.domainWildcards.forEach((wildcard) => {
      // Overlapped w/ DOMAIN-kEYWORD
      if (kwfilter(wildcard)) {
        return;
      }

      for (let i = 0; i < strategiesLen; i++) {
        const strategy = strategies[i];
        strategy.writeDomainWildcard(wildcard);
      }
    });
  }

  const userAgent = new Set(data.userAgents);
  const processName = new Set(data.processNames);
  const processPath = new Set(data.processPaths);
  const sourcePort = new Set(data.sourcePorts);
  const destPort = new Set(data.destPorts);
  const urlRegex = new Set(data.urlRegexes);

  for (let i = 0; i < strategiesLen; i++) {
    const strategy = strategies[i];

    if (userAgent.size) {
      strategy.writeUserAgents(userAgent);
    }
    if (processName.size) {
      strategy.writeProcessNames(processName);
    }
    if (processPath.size) {
      strategy.writeProcessPaths(processPath);
    }

    if (data.sourceIpCidrs.length) {
      strategy.writeSourceIpCidrs(data.sourceIpCidrs);
    }

    if (sourcePort.size) {
      strategy.writeSourcePorts(sourcePort);
    }
    if (destPort.size) {
      strategy.writeDestinationPorts(destPort);
    }
    if (data.otherRules.length) {
      strategy.writeOtherRules(data.otherRules);
    }
    if (urlRegex.size) {
      strategy.writeUrlRegexes(urlRegex);
    }
  }

  let ipcidr: string[] | null = null;
  let ipcidrNoResolve: string[] | null = null;
  let ipcidr6: string[] | null = null;
  let ipcidr6NoResolve: string[] | null = null;

  if (data.ipCidrs.length) {
    ipcidr = mergeCidr(data.ipCidrs, true);
  }
  if (data.ipCidrsNoResolve.length) {
    ipcidrNoResolve = mergeCidr(data.ipCidrsNoResolve, true);
  }
  if (data.ipCidr6s.length) {
    ipcidr6 = data.ipCidr6s;
  }
  if (data.ipCidr6sNoResolve.length) {
    ipcidr6NoResolve = data.ipCidr6sNoResolve;
  }

  const ipasn = new Set(data.ipAsns);
  const ipasnNoResolve = new Set(data.ipAsnsNoResolve);
  const geoip = new Set(data.geoips);
  const geoipNoResolve = new Set(data.geoipsNoResolve);

  for (let i = 0; i < strategiesLen; i++) {
    const strategy = strategies[i];
    // no-resolve
    if (ipcidrNoResolve) {
      strategy.writeIpCidrs(ipcidrNoResolve, true);
    }
    if (ipcidr6NoResolve) {
      strategy.writeIpCidr6s(ipcidr6NoResolve, true);
    }
    if (ipasnNoResolve.size) {
      strategy.writeIpAsns(ipasnNoResolve, true);
    }
    if (geoipNoResolve.size) {
      strategy.writeGeoip(geoipNoResolve, true);
    }

    // triggers DNS resolution
    if (ipcidr?.length) {
      strategy.writeIpCidrs(ipcidr, false);
    }
    if (ipcidr6?.length) {
      strategy.writeIpCidr6s(ipcidr6, false);
    }
    if (ipasn.size) {
      strategy.writeIpAsns(ipasn, false);
    }
    if (geoip.size) {
      strategy.writeGeoip(geoip, false);
    }
  }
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
