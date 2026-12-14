import type { Span } from '../../trace';
import { ClashClassicRuleSet, ClashIPSet } from '../writing-strategy/clash';
import { SingboxSource } from '../writing-strategy/singbox';
import { SurgeRuleSet } from '../writing-strategy/surge';
import { FileOutput } from './base';

export class IPListOutput extends FileOutput {
  constructor(span: Span, id: string, clashUseRule = true) {
    super(span, id, [
      new SurgeRuleSet('ip'),
      clashUseRule ? new ClashClassicRuleSet('ip') : new ClashIPSet(),
      new SingboxSource('ip')
    ]);
  }
}
