import type { Artifact, HashBannerMetadata, RuleIR } from './types.ts';
import { emitClashClassical } from './internal/clash-classical.ts';

export type { HashBannerMetadata };

function classical(ir: RuleIR, metadata?: HashBannerMetadata): Artifact {
  return emitClashClassical(ir, metadata, {
    backend: 'legacy-clash-premium',
    dialect: 'legacy-clash-premium',
    supportsWildcard: false,
    supportsAsn: false
  });
}

export const legacyClashPremium = {
  classical
} as const;
