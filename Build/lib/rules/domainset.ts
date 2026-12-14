import type { Span } from '../../trace';
import { AdGuardHome } from '../writing-strategy/adguardhome';
import { ClashDomainSet } from '../writing-strategy/clash';
import { SingboxSource } from '../writing-strategy/singbox';
import { SurgeDomainSet } from '../writing-strategy/surge';
import { FileOutput } from './base';

export class DomainsetOutput extends FileOutput {
  constructor(span: Span, id: string) {
    super(span, id, [
      new SurgeDomainSet(),
      new ClashDomainSet(),
      new SingboxSource('domainset')
    ]);
  }
}

export class AdGuardHomeOutput extends FileOutput {
  constructor(
    span: Span,
    id: string,
    outputDir: string
  ) {
    super(span, id, [
      new AdGuardHome(outputDir)
    ]);
  }
}
