import { ClashClassicRuleSetWriter, ClashDomainSetWriter, ClashIpSetWriter } from 'split-tunnel/writer/clash';
import { BaseWriteStrategy } from './base';
import { withBannerArray } from '../misc';
import { OUTPUT_CLASH_DIR } from '../../constants/dir';
import { MARKER_DOMAIN } from '../../constants/description';

export class ClashDomainSet extends BaseWriteStrategy {
  readonly fileExtension = 'txt';
  readonly type = 'domainset';

  public readonly writer = new ClashDomainSetWriter();

  constructor(public readonly outputDir = OUTPUT_CLASH_DIR) {
    super(outputDir);
    this.writer.writeDomain(MARKER_DOMAIN);
  }

  withPadding = withBannerArray;
}

export class ClashIPSet extends BaseWriteStrategy {
  readonly fileExtension = 'txt';
  readonly type = 'ip';

  public readonly writer = new ClashIpSetWriter();

  constructor(public readonly outputDir = OUTPUT_CLASH_DIR) {
    super(outputDir);
  }

  withPadding = withBannerArray;
}

export class ClashClassicRuleSet extends BaseWriteStrategy {
  readonly fileExtension = 'txt';

  public readonly writer = new ClashClassicRuleSetWriter();

  constructor(public readonly type: 'ip' | 'non_ip' | (string & {}), public readonly outputDir = OUTPUT_CLASH_DIR) {
    super(outputDir);
    this.writer.writeDomain(MARKER_DOMAIN);
  }

  withPadding = withBannerArray;
}
