import { LegacyClashPremiumRuleSetWriter } from 'split-tunnel/writer/legacy-clash-premium';
import { OUTPUT_LEAGCY_CLASH_PREMIUM_DIR } from '../../constants/dir';
import { BaseWriteStrategy } from './base';
import { withBannerArray } from '../misc';
import { MARKER_DOMAIN } from '../../constants/description';

export class LegacyClashPremiumClassicRuleSet extends BaseWriteStrategy {
  readonly fileExtension = 'txt';

  public readonly writer = new LegacyClashPremiumRuleSetWriter();

  constructor(public readonly type: 'ip' | 'non_ip' /* | (string & {}) */, public readonly outputDir = OUTPUT_LEAGCY_CLASH_PREMIUM_DIR) {
    super(outputDir);
    this.writer.writeDomain(MARKER_DOMAIN);
  }

  withPadding = withBannerArray;
}
