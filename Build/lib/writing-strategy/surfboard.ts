import { SurfboardRuleSetWriter } from 'split-tunnel/writer/surfboard';
import { BaseWriteStrategy } from './base';
import { withBannerArray } from '../misc';
import { OUTPUT_SURFBOARD_DIR } from '../../constants/dir';
import { MARKER_DOMAIN } from '../../constants/description';

export class SurfboardRuleSet extends BaseWriteStrategy {
  readonly fileExtension = 'conf';

  public readonly writer = new SurfboardRuleSetWriter();

  constructor(public readonly type: 'ip' | 'non_ip' /* | (string & {}) */, public readonly outputDir = OUTPUT_SURFBOARD_DIR) {
    super(outputDir);
    this.writer.writeDomain(MARKER_DOMAIN);
  }

  withPadding = withBannerArray;
}
