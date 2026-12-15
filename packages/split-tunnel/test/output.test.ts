import { tracingChannel } from 'node:diagnostics_channel';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'mocha';
import { expect } from 'earl';
import { RuleBuilder } from '../src/ir.ts';
import { RuleWriter } from '../src/writer.ts';
import type { RuleOutputMetadata } from '../src/writer.ts';
import { writeRuleIRToFiles } from '../src/output.ts';
import { SurgeDomainSetWriter, SurgeRuleSetWriter } from '../src/writer/surge.ts';
import { ClashClassicRuleSetWriter, ClashDomainSetWriter, ClashIpSetWriter } from '../src/writer/clash.ts';
import { LegacyClashPremiumRuleSetWriter } from '../src/writer/legacy-clash-premium.ts';
import { SurfboardRuleSetWriter } from '../src/writer/surfboard.ts';
import { SingboxWriter } from '../src/writer/singbox.ts';
import { AdGuardHomeWriter } from '../src/writer/adguardhome.ts';
import { extractContentHash } from '../src/output/content-hash.ts';

class NullWriter extends RuleWriter {
  public readonly name = 'null-writer';

  private readonly lines = null;

  public toLines(): null {
    return this.lines;
  }
}

class TrailingEmptyLineWriter extends RuleWriter {
  public readonly name = 'trailing-empty';

  private readonly lines: string[] = ['line1', ''];

  public toLines(): string[] {
    return this.lines;
  }
}

class CustomBannerWithoutHashWriter extends RuleWriter {
  public readonly name = 'custom-no-hash';

  private readonly lines: string[] = ['rule1'];

  public toLines(): string[] {
    return this.lines;
  }

  // eslint-disable-next-line @typescript-eslint/class-methods-use-this -- overrides RuleWriter#formatBanner
  public override formatBanner(metadata: RuleOutputMetadata, content: string[]): string[] {
    return [`# ${metadata.title}`, ...content];
  }
}

describe('writeRuleIRToFiles', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'split-tunnel-output-'));
  });

  afterEach(async () => {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it('no-ops when targets array is empty and skips null-content writers', async () => {
    const ir = new RuleBuilder().addDomain('example.com').toIR();
    expect(await writeRuleIRToFiles(ir, [], { title: 'Empty' })).toEqual([]);

    const outPath = path.join(tmpDir, 'skipped.txt');
    const results = await writeRuleIRToFiles(ir, [{ writer: new NullWriter(), filePath: outPath }], { title: 'Skipped' });
    expect(results).toEqual([{ name: 'null-writer', filePath: outPath, status: 'skipped' }]);
    expect(fs.existsSync(outPath)).toEqual(false);
  });

  it('writes formatted outputs for all writers, returns statuses, skips unchanged writes, and emits diagnostics_channel events', async () => {
    const ir = new RuleBuilder()
      .addDomain('example.com')
      .addDomainSuffix('sub.org')
      .addCidr4('1.1.1.1')
      .toIR();

    const date1 = new Date('2026-01-01T00:00:00.000Z');
    const date2 = new Date('2026-06-01T00:00:00.000Z');

    const files = {
      surgeDomain: path.join(tmpDir, 'surge/domain.conf'),
      surgeRule: path.join(tmpDir, 'surge/rule.conf'),
      clashDomain: path.join(tmpDir, 'clash/domain.txt'),
      clashIp: path.join(tmpDir, 'clash/ip.txt'),
      clashClassic: path.join(tmpDir, 'clash/classic.txt'),
      legacyClash: path.join(tmpDir, 'legacy/classic.txt'),
      surfboard: path.join(tmpDir, 'surfboard/rule.conf'),
      singbox: path.join(tmpDir, 'singbox/rule.json'),
      adguard: path.join(tmpDir, 'adguard/rule.txt')
    };

    const makeTargets = () => [
      { writer: new SurgeDomainSetWriter(), filePath: files.surgeDomain },
      { writer: new SurgeRuleSetWriter(), filePath: files.surgeRule },
      { writer: new ClashDomainSetWriter(), filePath: files.clashDomain },
      { writer: new ClashIpSetWriter(), filePath: files.clashIp },
      { writer: new ClashClassicRuleSetWriter(), filePath: files.clashClassic },
      { writer: new LegacyClashPremiumRuleSetWriter(), filePath: files.legacyClash },
      { writer: new SurfboardRuleSetWriter(), filePath: files.surfboard },
      { writer: new SingboxWriter(), filePath: files.singbox },
      { writer: new AdGuardHomeWriter(), filePath: files.adguard }
    ];

    const meta = {
      title: 'Test Ruleset',
      description: ['Line 1', '', 'Line 2'],
      dataSources: ['https://b.example', 'https://a.example', 'https://a.example'],
      date: date1,
      expires: '6 hours',
      license: 'https://example.com/LICENSE',
      homepage: 'https://example.com'
    };

    let writeIREvents = 0;
    let outputFilesEvents = 0;
    let targetEvents = 0;
    let compareEvents = 0;
    let writeEvents = 0;

    const writeIRSub = { start() { writeIREvents++; } };
    const outputFilesSub = { asyncEnd() { outputFilesEvents++; } };
    const targetSub = { asyncEnd() { targetEvents++; } };
    const compareSub = { asyncEnd() { compareEvents++; } };
    const writeSub = { asyncEnd() { writeEvents++; } };

    const chWriteIR = tracingChannel('split-tunnel:output:write-ir');
    const chOutputFiles = tracingChannel('split-tunnel:output:files');
    const chTarget = tracingChannel('split-tunnel:output:target');
    const chCompare = tracingChannel('split-tunnel:output:compare');
    const chWrite = tracingChannel('split-tunnel:output:write');

    chWriteIR.subscribe(writeIRSub);
    chOutputFiles.subscribe(outputFilesSub);
    chTarget.subscribe(targetSub);
    chCompare.subscribe(compareSub);
    chWrite.subscribe(writeSub);

    try {
      const run1 = await writeRuleIRToFiles(ir, makeTargets(), meta);
      expect(run1.length).toEqual(9);
      expect(run1.every(r => r.status === 'created')).toEqual(true);
    } finally {
      chWriteIR.unsubscribe(writeIRSub);
      chOutputFiles.unsubscribe(outputFilesSub);
      chTarget.unsubscribe(targetSub);
      chCompare.unsubscribe(compareSub);
      chWrite.unsubscribe(writeSub);
    }

    expect(writeIREvents).toEqual(1);
    expect(outputFilesEvents).toEqual(1);
    expect(targetEvents).toEqual(9);
    expect(compareEvents).toEqual(9);
    expect(writeEvents).toEqual(9);

    const surgeContent1 = await fsp.readFile(files.surgeRule, 'utf8');
    expect(surgeContent1).toInclude('# Test Ruleset');
    expect(surgeContent1).toInclude('# Last Updated: 2026-01-01T00:00:00.000Z');
    expect(surgeContent1).toInclude('# This file contains data from:');
    expect(surgeContent1).toInclude('#   - https://a.example');
    expect(surgeContent1).toInclude('#   - https://b.example');
    expect(surgeContent1).toInclude('# $content-hash-v1$:');
    expect(surgeContent1).toInclude('################## EOF ##################');

    const adguardContent1 = await fsp.readFile(files.adguard, 'utf8');
    expect(adguardContent1).toInclude('! Title: Test Ruleset');
    expect(adguardContent1).toInclude('! Expires: 6 hours');
    expect(adguardContent1).toInclude('! License: https://example.com/LICENSE');
    expect(adguardContent1).toInclude('! Homepage: https://example.com');
    expect(adguardContent1).toInclude('! $content-hash-v1$:');
    expect(adguardContent1).toInclude('! EOF');

    const singboxJson = JSON.parse(await fsp.readFile(files.singbox, 'utf8'));
    expect(singboxJson.version).toEqual(2);
    expect(singboxJson.rules[0].domain).toEqual(['example.com']);

    // Second run with a later date but identical IR must bail out without touching files
    const run2 = await writeRuleIRToFiles(ir, makeTargets(), { ...meta, date: date2 });
    expect(run2.every(r => r.status === 'unchanged')).toEqual(true);
    expect(await fsp.readFile(files.surgeRule, 'utf8')).toEqual(surgeContent1);

    // Third run with changed IR rewrites files with the new date
    const irChanged = new RuleBuilder().addDomain('changed.example').toIR();
    const run3 = await writeRuleIRToFiles(irChanged, [{ writer: new SurgeRuleSetWriter(), filePath: files.surgeRule }], {
      ...meta,
      date: date2
    });
    expect(run3).toEqual([{ name: 'surge ruleset', filePath: files.surgeRule, status: 'updated' }]);
    const surgeContent3 = await fsp.readFile(files.surgeRule, 'utf8');
    expect(surgeContent3).toInclude('# Last Updated: 2026-06-01T00:00:00.000Z');
    expect(surgeContent3).toInclude('DOMAIN,changed.example');
  });

  it('supports sync worker mode, skipCompareWhenStatic, and fallback comparison without hash marker', async () => {
    const ir = new RuleBuilder().addDomain('sync.example').toIR();
    const jsonPath = path.join(tmpDir, 'sync/out.json');
    const rulePath = path.join(tmpDir, 'sync/out.conf');
    const customPath = path.join(tmpDir, 'sync/custom.conf');
    const trailingPath = path.join(tmpDir, 'sync/trailing.txt');

    // Pre-write a legacy file with comment lines but no hash marker so comparison falls back to compare-source
    await fsp.mkdir(path.dirname(rulePath), { recursive: true });
    await fsp.writeFile(
      rulePath,
      [
        '#########################################',
        '# Sync Test',
        '# Last Updated: 2020-01-01T00:00:00.000Z',
        '# Size: 1',
        '#',
        '# legacy-no-hash',
        '#########################################',
        'DOMAIN,sync.example',
        '################## EOF ##################'
      ].join('\n') + '\n',
      'utf8'
    );

    let syncWriteEvents = 0;
    const syncWriteSub = { end() { syncWriteEvents++; } };
    const chWrite = tracingChannel('split-tunnel:output:write');
    chWrite.subscribe(syncWriteSub);

    let results;
    try {
      results = await writeRuleIRToFiles(
        ir,
        [
          { writer: new SingboxWriter(), filePath: jsonPath },
          { writer: new SurgeRuleSetWriter(), filePath: rulePath },
          { writer: new CustomBannerWithoutHashWriter(), filePath: customPath },
          { writer: new TrailingEmptyLineWriter(), filePath: trailingPath }
        ],
        { title: 'Sync Test', dataSources: [] },
        { sync: true, skipCompareWhenStatic: true }
      );
    } finally {
      chWrite.unsubscribe(syncWriteSub);
    }

    expect(syncWriteEvents).toEqual(3);
    expect(results).toEqual([
      { name: 'singbox', filePath: jsonPath, status: 'written' },
      { name: 'surge ruleset', filePath: rulePath, status: 'unchanged' },
      { name: 'custom-no-hash', filePath: customPath, status: 'created' },
      { name: 'trailing-empty', filePath: trailingPath, status: 'written' }
    ]);
    expect(await fsp.readFile(customPath, 'utf8')).toEqual('# Sync Test\nrule1\n');
    expect(await fsp.readFile(trailingPath, 'utf8')).toEqual('line1\n\n');

    // Sync write without subscribers covers the unsubscribed sync fast path too
    const jsonPath2 = path.join(tmpDir, 'sync/out2.json');
    const runUnsub = await writeRuleIRToFiles(
      ir,
      [{ writer: new SingboxWriter(), filePath: jsonPath2 }],
      { title: 'Sync Test' },
      { sync: true, skipCompareWhenStatic: true }
    );
    expect(runUnsub).toEqual([{ name: 'singbox', filePath: jsonPath2, status: 'written' }]);

    // Trailing empty line writer pops trailing '' before comparing/writing and matches on subsequent run
    await fsp.writeFile(trailingPath, 'line1\n', 'utf8');
    const runTrailing = await writeRuleIRToFiles(
      ir,
      [{ writer: new TrailingEmptyLineWriter(), filePath: trailingPath }],
      { title: 'Sync Test' }
    );
    expect(runTrailing).toEqual([{ name: 'trailing-empty', filePath: trailingPath, status: 'unchanged' }]);

    // Non-hash file whose content actually differs updates cleanly via fallback comparison
    await fsp.writeFile(customPath, '# Sync Test\ndifferent\n', 'utf8');
    const runFallbackUpdate = await writeRuleIRToFiles(
      ir,
      [{ writer: new CustomBannerWithoutHashWriter(), filePath: customPath }],
      { title: 'Sync Test' }
    );
    expect(runFallbackUpdate).toEqual([{ name: 'custom-no-hash', filePath: customPath, status: 'updated' }]);
  });

  it('handles direct formatBanner calls without hash/optional metadata and malformed hash tokens', () => {
    const hashWriters = [
      new SurgeDomainSetWriter(),
      new SurgeRuleSetWriter(),
      new ClashDomainSetWriter(),
      new ClashIpSetWriter(),
      new ClashClassicRuleSetWriter(),
      new LegacyClashPremiumRuleSetWriter(),
      new SurfboardRuleSetWriter()
    ];
    for (let i = 0, len = hashWriters.length; i < len; i++) {
      const lines = hashWriters[i].formatBanner({ title: 'Minimal' }, ['a.com']);
      expect(lines[1]).toEqual('# Minimal');
      expect(lines.some(l => l.includes('$content-hash-v1$'))).toEqual(false);
    }

    const agh = new AdGuardHomeWriter();
    const aghLines = agh.formatBanner({ title: 'Minimal AGH' }, ['|a.com^']);
    expect(aghLines[0]).toEqual('! Title: Minimal AGH');
    expect(aghLines.some(l => l.startsWith('! Expires:'))).toEqual(false);
    expect(aghLines.some(l => l.startsWith('! License:'))).toEqual(false);
    expect(aghLines.some(l => l.startsWith('! Homepage:'))).toEqual(false);

    const singbox = new SingboxWriter();
    expect(singbox.formatBanner({ title: 'JSON' }, ['{}'])).toEqual(null);

    expect(extractContentHash('no marker here')).toEqual(null);
    expect(extractContentHash('$content-hash-v1$:unterminated')).toEqual(null);
    expect(extractContentHash('$content-hash-v1$:$')).toEqual(null);
    expect(extractContentHash('$content-hash-v1$:multi\nline$')).toEqual(null);
    expect(extractContentHash('# $content-hash-v1$:abc123$')).toEqual('$content-hash-v1$:abc123$');
  });
});
