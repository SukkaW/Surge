import { tracingChannel } from 'node:diagnostics_channel';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'mocha';
import { expect } from 'earl';
import { RuleSet } from '../src/index.ts';
import type { Artifact } from '../src/index.ts';
import { surge } from '../src/surge.ts';
import { mihomo } from '../src/mihomo.ts';
import { legacyClashPremium } from '../src/legacy-clash-premium.ts';
import { singBox } from '../src/sing-box.ts';
import { surfboard } from '../src/surfboard.ts';
import { adGuardHome } from '../src/adguardhome.ts';
import { compareAndWriteFile, writeFile, writeFileLines } from '../src/fs.ts';
import { TRACE_CHANNELS } from '../src/trace.ts';
import { extractContentHash } from '../src/internal/content-hash.ts';

describe('Artifact persistence and filesystem helpers', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'split-tunnel-fs-'));
  });

  afterEach(async () => {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it('skips null-content artifacts without creating or deleting files', async () => {
    const outPath = path.join(tmpDir, 'skipped.txt');
    const skippedArtifact: Artifact = { content: null, contentHash: null, unsupported: {} };

    expect(await writeFile(outPath, skippedArtifact)).toEqual({ filePath: outPath, status: 'skipped' });
    expect(fs.existsSync(outPath)).toEqual(false);

    // Existing file is not deleted when an artifact is intentionally skipped
    await fsp.writeFile(outPath, 'keep me\n', 'utf8');
    expect(await writeFile(outPath, skippedArtifact)).toEqual({ filePath: outPath, status: 'skipped' });
    expect(await fsp.readFile(outPath, 'utf8')).toEqual('keep me\n');
  });

  it('writes all 9 backend outputs, preserves bytes/dates/mtimes when unchanged, updates only affected targets, and emits trace events', async () => {
    const ir = new RuleSet()
      .addDomain('example.com')
      .addDomainSuffix('sub.org')
      .addCidr4('1.1.1.1')
      .compile();

    const date1 = new Date('2026-01-01T00:00:00.000Z');
    const date2 = new Date('2026-06-01T00:00:00.000Z');

    const files = {
      surgeDomain: path.join(tmpDir, 'surge/domain.conf'),
      surgeRule: path.join(tmpDir, 'surge/rule.conf'),
      mihomoDomain: path.join(tmpDir, 'mihomo/domain.txt'),
      mihomoIp: path.join(tmpDir, 'mihomo/ip.txt'),
      mihomoClassical: path.join(tmpDir, 'mihomo/classical.txt'),
      legacyClash: path.join(tmpDir, 'legacy/classical.txt'),
      surfboard: path.join(tmpDir, 'surfboard/rule.conf'),
      singbox: path.join(tmpDir, 'singbox/rule.json'),
      adguard: path.join(tmpDir, 'adguard/rule.txt')
    };

    const hashMeta = (date: Date, sources = ['https://b.example', 'https://a.example', 'https://a.example']) => ({
      title: 'Test Ruleset',
      description: ['Line 1', '', 'Line 2'],
      dataSources: sources,
      date
    });

    const aghMeta = (date: Date, expires = '6 hours') => ({
      ...hashMeta(date),
      expires,
      license: 'https://example.com/LICENSE',
      homepage: 'https://example.com'
    });

    let emitEvents = 0;
    let compareEvents = 0;
    let writeEvents = 0;

    const emitSub = { start() { emitEvents++; } };
    const compareSub = { asyncEnd() { compareEvents++; } };
    const writeSub = { asyncEnd() { writeEvents++; } };

    const chEmit = tracingChannel(TRACE_CHANNELS.emit);
    const chCompare = tracingChannel(TRACE_CHANNELS.compare);
    const chWrite = tracingChannel(TRACE_CHANNELS.write);

    chEmit.subscribe(emitSub);
    chCompare.subscribe(compareSub);
    chWrite.subscribe(writeSub);

    const writeAll = (date: Date, targetIR = ir, sources?: string[]) => Promise.all([
      writeFile(files.surgeDomain, surge.domainset(targetIR, hashMeta(date, sources))),
      writeFile(files.surgeRule, surge.ruleset(targetIR, hashMeta(date, sources))),
      writeFile(files.mihomoDomain, mihomo.domainset(targetIR, hashMeta(date, sources))),
      writeFile(files.mihomoIp, mihomo.ipcidr(targetIR, hashMeta(date, sources))),
      writeFile(files.mihomoClassical, mihomo.classical(targetIR, hashMeta(date, sources))),
      writeFile(files.legacyClash, legacyClashPremium.classical(targetIR, hashMeta(date, sources))),
      writeFile(files.surfboard, surfboard.ruleset(targetIR, hashMeta(date, sources))),
      writeFile(files.singbox, singBox.ruleset(targetIR)),
      writeFile(files.adguard, adGuardHome.filter(targetIR, aghMeta(date)))
    ]);

    try {
      const run1 = await writeAll(date1);
      expect(run1.length).toEqual(9);
      expect(run1.every(r => r.status === 'created')).toEqual(true);
      expect(emitEvents).toEqual(9);
      expect(compareEvents).toEqual(9);
      expect(writeEvents).toEqual(9);

      // Rewind mtimes so we can assert unchanged writes do not touch mtime
      const past = new Date('2025-01-01T00:00:00.000Z');
      const filePaths = Object.values(files);
      await Promise.all(filePaths.map(filePath => fsp.utimes(filePath, past, past)));

      const surgeContent1 = await fsp.readFile(files.surgeRule, 'utf8');
      expect(surgeContent1).toInclude('# Test Ruleset');
      expect(surgeContent1).toInclude('# Last Updated: 2026-01-01T00:00:00.000Z');
      expect(surgeContent1).toInclude('# This file contains data from:');
      expect(surgeContent1).toInclude('#   - https://a.example');
      expect(surgeContent1).toInclude('#   - https://b.example');
      expect(surgeContent1).toInclude('# $content-hash-v1$:');
      expect(surgeContent1).toInclude('################## EOF ##################');

      // Second run with later date and reordered/deduplicated dataSources: unchanged, no write events, mtime preserved
      emitEvents = 0;
      compareEvents = 0;
      writeEvents = 0;
      const run2 = await writeAll(date2, ir, ['https://a.example', 'https://b.example']);
      expect(run2.every(r => r.status === 'unchanged')).toEqual(true);
      expect(emitEvents).toEqual(9);
      expect(compareEvents).toEqual(9);
      expect(writeEvents).toEqual(0);
      expect(await fsp.readFile(files.surgeRule, 'utf8')).toEqual(surgeContent1);
      const stats = await Promise.all(filePaths.map(filePath => fsp.stat(filePath)));
      for (let i = 0, len = stats.length; i < len; i++) {
        expect(stats[i].mtimeMs).toEqual(past.getTime());
      }
    } finally {
      chEmit.unsubscribe(emitSub);
      chCompare.unsubscribe(compareSub);
      chWrite.unsubscribe(writeSub);
    }

    // A rule change affecting only Surge ruleset (e.g. USER-AGENT) does not refresh domainset or Mihomo
    const irUa = new RuleSet()
      .addDomain('example.com')
      .addDomainSuffix('sub.org')
      .addCidr4('1.1.1.1')
      .addUserAgent('curl/*')
      .compile();
    expect((await writeFile(files.surgeRule, surge.ruleset(irUa, hashMeta(date2)))).status).toEqual('updated');
    expect((await writeFile(files.surgeDomain, surge.domainset(irUa, hashMeta(date2)))).status).toEqual('unchanged');
    expect((await writeFile(files.mihomoClassical, mihomo.classical(irUa, hashMeta(date2)))).status).toEqual('unchanged');

    // Changing AdGuard-specific metadata invalidates its content hash
    const aghUpdated = await writeFile(files.adguard, adGuardHome.filter(ir, aghMeta(date2, '12 hours')));
    expect(aghUpdated).toEqual({ filePath: files.adguard, status: 'updated' });
    expect(await fsp.readFile(files.adguard, 'utf8')).toInclude('! Expires: 12 hours');

    // Changing stable title/description/dataSources updates bannered file
    expect((await writeFile(files.surgeDomain, surge.domainset(ir, {
      ...hashMeta(date2),
      title: 'Renamed Ruleset'
    }))).status).toEqual('updated');

    // Bannerless equal-size byte change and different-size change
    const irChanged = new RuleSet().addDomain('changed.example').compile();
    expect(await writeFile(files.singbox, singBox.ruleset(irChanged))).toEqual({ filePath: files.singbox, status: 'updated' });
    const irSameSize = new RuleSet().addDomain('changex.example').compile();
    expect(await writeFile(files.singbox, singBox.ruleset(irSameSize))).toEqual({ filePath: files.singbox, status: 'updated' });
  });

  it('handles legacy hashless fallback, custom plain Artifacts, raw line helpers without mutating arrays, and malformed hash tokens', async () => {
    const ir = new RuleSet().addDomain('legacy.example').compile();
    const legacyPath = path.join(tmpDir, 'legacy/out.conf');
    await fsp.mkdir(path.dirname(legacyPath), { recursive: true });
    await fsp.writeFile(
      legacyPath,
      [
        '#########################################',
        '# Legacy Test',
        '# Last Updated: 2020-01-01T00:00:00.000Z',
        '# Size: 1',
        '#',
        '# legacy-no-hash',
        '#########################################',
        'DOMAIN,legacy.example',
        '################## EOF ##################'
      ].join('\n') + '\n',
      'utf8'
    );

    const legacySame = await writeFile(legacyPath, surge.ruleset(ir, { title: 'Legacy Test', dataSources: [] }));
    expect(legacySame).toEqual({ filePath: legacyPath, status: 'unchanged' });

    // Plain custom Artifact with contentHash also falls back cleanly via content.split('\n')
    const customArtifact: Artifact = {
      content: [
        '# 1',
        '# 2',
        '# 3',
        '# 4',
        '# 5',
        '# 6',
        '# 7',
        'DOMAIN,legacy.example',
        '# EOF'
      ].join('\n') + '\n',
      contentHash: '$content-hash-v1$:fake$',
      unsupported: {}
    };
    expect(await writeFile(legacyPath, customArtifact)).toEqual({ filePath: legacyPath, status: 'unchanged' });

    const legacyChanged = await writeFile(
      legacyPath,
      surge.ruleset(new RuleSet().addDomain('other.example').compile(), { title: 'Legacy Test' })
    );
    expect(legacyChanged).toEqual({ filePath: legacyPath, status: 'updated' });

    // compareAndWriteFile and writeFileLines never mutate caller's lines array
    const rawPath = path.join(tmpDir, 'raw/module.sgmodule');
    const inputLines = ['#!name=Test', '#!desc=2026-01-01', 'rule=1', ''];
    expect(await compareAndWriteFile(rawPath, inputLines)).toEqual({ filePath: rawPath, status: 'created' });
    expect(inputLines).toEqual(['#!name=Test', '#!desc=2026-01-01', 'rule=1', '']);
    expect(await compareAndWriteFile(rawPath, ['#!name=Test', '#!desc=2026-06-01', 'rule=1'])).toEqual({ filePath: rawPath, status: 'unchanged' });
    expect(await compareAndWriteFile(rawPath, ['#!name=Test', 'rule=2'])).toEqual({ filePath: rawPath, status: 'updated' });

    const directPath = path.join(tmpDir, 'direct/file.txt');
    await writeFileLines(directPath, ['hello', '']);
    expect(await fsp.readFile(directPath, 'utf8')).toEqual('hello\n');

    // Minimal metadata & malformed hash tokens
    const minimalHash = surge.domainset(ir, { title: 'Minimal' });
    expect(minimalHash.content!).toInclude('# Minimal\n');
    expect(minimalHash.contentHash).toBeA(String);

    const minimalAgh = adGuardHome.filter(ir, { title: 'Minimal AGH' });
    expect(minimalAgh.content!).toInclude('! Title: Minimal AGH\n');
    expect(minimalAgh.content!).not.toInclude('! Expires:');
    expect(minimalAgh.content!).not.toInclude('! License:');
    expect(minimalAgh.content!).not.toInclude('! Homepage:');

    expect(extractContentHash('no marker here')).toEqual(null);
    expect(extractContentHash('$content-hash-v1$:unterminated')).toEqual(null);
    expect(extractContentHash('$content-hash-v1$:$')).toEqual(null);
    expect(extractContentHash('$content-hash-v1$:multi\nline$')).toEqual(null);
    expect(extractContentHash('# $content-hash-v1$:abc123$')).toEqual('$content-hash-v1$:abc123$');
  });
});
