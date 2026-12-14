import { AdGuardHomeWriter } from 'split-tunnel/writer/adguardhome';
import { BaseWriteStrategy } from './base';

export class AdGuardHome extends BaseWriteStrategy {
  readonly fileExtension = 'txt';
  readonly type = '';

  public readonly writer = new AdGuardHomeWriter();

  // eslint-disable-next-line @typescript-eslint/class-methods-use-this -- abstract method
  withPadding(title: string, description: string[] | readonly string[], date: Date, content: string[], contentHash: string | null): string[] {
    return [
      `! Title: ${title}`,
      '! Last modified: ' + date.toUTCString(),
      '! Expires: 6 hours',
      '! License: https://github.com/SukkaW/Surge/blob/master/LICENSE',
      '! Homepage: https://github.com/SukkaW/Surge',
      `! Description: ${description.join(' ')}`,
      ...(contentHash ? [`! ${contentHash}`] : []),
      '!',
      ...content,
      '! EOF'
    ];
  }
}
