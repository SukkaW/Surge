import { SingboxWriter } from 'split-tunnel/writer/singbox';
import { BaseWriteStrategy } from './base';
import { withIdentityContent } from '../misc';
import { OUTPUT_SINGBOX_DIR } from '../../constants/dir';
import { MARKER_DOMAIN } from '../../constants/description';

export class SingboxSource extends BaseWriteStrategy {
  readonly fileExtension = 'json';

  // JSON output has no metadata comment at all, nothing to preserve
  protected override readonly skipCompareOnCI = true;

  public readonly writer = new SingboxWriter();

  constructor(
    /** Since sing-box only have one format that does not reflect type, we need to specify it */
    public type: 'domainset' | 'non_ip' | 'ip' /* | (string & {}) */,
    public readonly outputDir = OUTPUT_SINGBOX_DIR
  ) {
    super(outputDir);
    this.writer.writeDomain(MARKER_DOMAIN);
    this.writer.writeDomainSuffix(MARKER_DOMAIN);
  }

  withPadding = withIdentityContent;
}
