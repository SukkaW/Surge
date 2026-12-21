import path from 'node:path';
import { RuleSet } from 'split-tunnel';
import { surgeDomainset } from './lib/ingest-surge';

import tldts from 'tldts-experimental';
import { SpanCategory, task } from './trace';
import { SHARED_DESCRIPTION } from './constants/description';
import { readFileIntoProcessedArray } from './lib/fetch-text-by-line';

import { output } from './lib/rules/output';
import { SOURCE_DIR } from './constants/dir';
import { $$fetch } from './lib/fetch-retry';

import { fastUri } from 'fast-uri';

interface SpeedTestServer {
  url: string,
  lat: string,
  lon: string,
  distance: number,
  name: string,
  country: string,
  cc: string,
  sponsor: string,
  id: string,
  preferred: number,
  https_functional: number,
  host: string
}

const getSpeedtestHostsGroupsPromise = $$fetch('https://speedtest-net-servers.cdn.skk.moe/servers.json')
  .then(res => res.json() as Promise<SpeedTestServer[]>)
  .then((data) => data.reduce<string[]>((prev, cur) => {
    let hn: string | null | undefined = null;
    if (cur.host) {
      hn = tldts.getHostname(cur.host, { detectIp: false, validateHostname: true });
      if (hn) {
        prev.push(hn.trim()); // speedtest API typo: "url":"http:// t4y-toronto-ca-osts1.ser.tek4you.ca:8080/speedtest/upload.php"
      }
    }
    if (cur.url) {
      hn = fastUri.parse(cur.url).host;
      if (hn) {
        prev.push(hn.trim()); // speedtest API typo: "url":"http:// t4y-toronto-ca-osts1.ser.tek4you.ca:8080/speedtest/upload.php"
      }
    }
    return prev;
  }, []));

interface LibreSpeedServerInfo {
  name: string,
  dlURL: string,
  ulURL: string,
  pingURL: string,
  getIpURL: string,
  server: string,
  sponsorName: string
}

const getLibrespeedBackendsPromise = $$fetch('https://speedtest-net-servers.cdn.skk.moe/librespeed-servers.json')
  .then(res => res.json() as Promise<LibreSpeedServerInfo[]>)
  .then((data) => data.reduce<string[]>((prev, cur) => {
    let hn: string | null | undefined = null;
    if (cur.server) {
      hn = fastUri.parse(cur.server).host;
      if (hn) {
        prev.push(hn.trim());
      }
    }

    return prev;
  }, []));

export const buildSpeedtestDomainSet = task(require.main === module, __filename)(
  async (span) => {
    const out = output(span);
    const speedtest = out('domainset/speedtest');

    const [localSpeedtest, prevSpeedtest, speedtestHosts, librespeedBackends] = await Promise.all([
      readFileIntoProcessedArray(path.resolve(SOURCE_DIR, 'domainset/speedtest.conf')),
      readFileIntoProcessedArray(speedtest.paths.surge),
      span.traceChildPromise('get speedtest.net servers', getSpeedtestHostsGroupsPromise, SpanCategory.Network),
      span.traceChildPromise('get librespeed backends', getLibrespeedBackendsPromise, SpanCategory.Network)
    ]);

    const ir = span.traceChildSync('build RuleIR', () => new RuleSet()
      .ingest(surgeDomainset(localSpeedtest))
      .ingest(surgeDomainset(prevSpeedtest))
      .addDomain(speedtestHosts)
      .addDomain(librespeedBackends)
      .compile(), SpanCategory.Compute);

    return speedtest.write(ir, {
      title: 'Sukka\'s Ruleset - Speedtest Domains',
      description: [
        ...SHARED_DESCRIPTION,
        '',
        'This file contains common speedtest endpoints.'
      ]
    });
  }
);
