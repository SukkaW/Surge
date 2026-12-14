import { SpanCategory } from '../../trace';
import type { Span } from '../../trace';
import { RuleBuilder } from 'split-tunnel/ir';
import type { RuleIR } from 'split-tunnel/ir';
import { not, nullthrow } from 'foxts/guard';
import { addArrayElementsToSet } from 'foxts/add-array-elements-to-set';
import type { MaybePromise } from '../misc';
import type { BaseWriteStrategy } from '../writing-strategy/base';
import { SurgeMitmSgmodule } from '../writing-strategy/surge';
import { appendArrayInPlace } from 'foxts/append-array-in-place';
import { isMainThread } from 'node:worker_threads';
import { resolveStrategyOutputPath, serializeStrategy, writeDataToStrategies } from './strategy-write-data';
import type { OutputWorkerPayload } from './strategy-write-data';
import { getBuildWorkerFarm } from '../build-worker-farm';

/**
 * Below this many dumped domain entries, formatting + hashing + writing inline is
 * cheaper than a worker round trip (and avoids tiny outputs queueing behind big
 * jobs in the farm). Today only the reject domainsets / adguardhome outputs cross
 * this threshold.
 */
const OUTPUT_WORKER_THRESHOLD = 20000;

/**
 * Holds the universal rule data (domain, ip, url-regex, etc. etc.)
 * This class is not about format, instead it will call the class that does
 */
export class FileOutput extends RuleBuilder {
  protected strategies: BaseWriteStrategy[] = [];

  protected dataSource = new Set<string>();

  private pendingPromise: Promise<any> | null = null;

  /**
   * The `RuleOutput#id` span is only opened by write(): between construction and
   * write() this object merely accumulates sources, and that time already belongs
   * to the sibling spans doing the downloading / reading.
   */
  protected readonly parentSpan: Span;

  constructor($span: Span, protected readonly id: string) {
    super();
    this.parentSpan = $span;
  }

  protected title: string | null = null;
  withTitle(title: string) {
    this.title = title;
    return this;
  }

  public withStrategies(strategies: BaseWriteStrategy[]) {
    this.strategies = strategies;
    return this;
  }

  withExtraStrategies(strategy: BaseWriteStrategy) {
    this.strategies.push(strategy);
  }

  protected description: string[] | null = null;
  withDescription(description: string[] | readonly string[]) {
    this.description = description as string[];
    return this;
  }

  appendDescription(description: string | string[], ...rest: string[]) {
    this.description ??= [];
    if (typeof description === 'string') {
      this.description.push(description);
    } else {
      appendArrayInPlace(this.description, description);
    }

    if (rest.length) {
      appendArrayInPlace(this.description, rest);
    }

    return this;
  }

  protected date = new Date();
  withDate(date: Date) {
    this.date = date;
    return this;
  }

  addIPASN(asn: string) {
    return this.addIpAsn(asn);
  }

  bulkAddIPASN(asns: string[]) {
    return this.bulkAddIpAsn(asns);
  }

  private addDomainsetLine(line: string) {
    const otherPoundSign = line.lastIndexOf('#');

    if (otherPoundSign > 0) {
      line = line.slice(0, otherPoundSign).trimEnd();
    }

    if (line[0] === '.') {
      this.addDomainSuffix(line);
    } else {
      this.domainTrie.add(line);
    }
  }

  private async addFromDomainsetPromise(source: MaybePromise<AsyncIterable<string> | Iterable<string> | string[]>) {
    const resolved = await source;
    // `for await` over a plain array still yields to the microtask queue once
    // per element; the parsed remote lists are hundreds of thousands of lines
    if (Array.isArray(resolved)) {
      for (let i = 0, len = resolved.length; i < len; i++) {
        this.addDomainsetLine(resolved[i]);
      }
      return;
    }
    for await (const line of resolved) {
      this.addDomainsetLine(line);
    }
  }

  addFromDomainset(source: MaybePromise<AsyncIterable<string> | Iterable<string> | string[]>) {
    if (this.pendingPromise) {
      this.pendingPromise = this.pendingPromise.then(() => this.addFromDomainsetPromise(source));
      return this;
    }
    this.pendingPromise = this.addFromDomainsetPromise(source);
    return this;
  }

  private async addFromRulesetPromise(source: MaybePromise<AsyncIterable<string> | Iterable<string> | string[]>) {
    for await (let line of await source) {
      const otherPoundSign = line.lastIndexOf('#');

      if (otherPoundSign > 0) {
        line = line.slice(0, otherPoundSign).trimEnd();
      }

      const splitted = line.split(',');
      const type = splitted[0].toUpperCase();
      const value = splitted[1];
      const arg = splitted[2];

      switch (type) {
        case 'DOMAIN':
          this.addDomain(value);
          break;
        case 'DOMAIN-SUFFIX':
          this.addDomainSuffix(value);
          break;
        case 'DOMAIN-KEYWORD':
          this.addDomainKeyword(value);
          break;
        case 'DOMAIN-WILDCARD':
          this.addDomainWildcard(value);
          break;
        case 'USER-AGENT':
          this.addUserAgent(value);
          break;
        case 'PROCESS-NAME':
          if (value.includes('/') || value.includes('\\')) {
            this.addProcessPath(value);
          } else {
            this.addProcessName(value);
          }
          break;
        case 'URL-REGEX':
          // Surge splits rule lines on `,`, a comma in the regex (e.g. `\d{1,3}`) truncates the pattern
          if (splitted.length > 2) {
            throw new TypeError(`URL-REGEX must not contain ",": ${line}`);
          }
          this.addUrlRegex(value);
          break;
        case 'IP-CIDR':
          this.addCidr4(value, arg === 'no-resolve');
          break;
        case 'IP-CIDR6':
          this.addCidr6(value, arg === 'no-resolve');
          break;
        case 'IP-ASN':
          this.addIpAsn(value, arg === 'no-resolve');
          break;
        case 'GEOIP':
          this.addGeoip(value, arg === 'no-resolve');
          break;
        case 'SRC-IP':
          this.addSourceIpCidr(value);
          break;
        case 'SRC-PORT':
          this.addSourcePort(value);
          break;
        case 'DEST-PORT':
          this.addDestPort(value);
          break;
        case 'PROTOCOL':
          this.addProtocol(value);
          break;
        default:
          this.addOtherRule(line);
          break;
      }
    }
  }

  addFromRuleset(source: MaybePromise<AsyncIterable<string> | Iterable<string>>) {
    if (this.pendingPromise) {
      this.pendingPromise = this.pendingPromise.then(() => this.addFromRulesetPromise(source));
      return this;
    }
    this.pendingPromise = this.addFromRulesetPromise(source);
    return this;
  }

  addAnyCIDR(cidr: string, noResolve = false) {
    return this.addCidr(cidr, noResolve);
  }

  bulkAddAnyCIDR(cidrs: string[], noResolve = false) {
    return this.bulkAddCidr(cidrs, noResolve);
  }

  bulkAddCIDR4(cidrs: string[]) {
    return this.bulkAddCidr4(cidrs, false);
  }

  bulkAddCIDR4NoResolve(cidrs: string[]) {
    return this.bulkAddCidr4(cidrs, true);
  }

  bulkAddCIDR6(cidrs: string[]) {
    return this.bulkAddCidr6(cidrs, false);
  }

  bulkAddCIDR6NoResolve(cidrs: string[]) {
    return this.bulkAddCidr6(cidrs, true);
  }

  /**
   * Add data source information. This will be rendered inside description
   */
  appendDataSource(source: string | string[]) {
    if (typeof source === 'string') {
      this.dataSource.add(source);
    } else {
      addArrayElementsToSet(this.dataSource, source);
    }

    return this;
  }

  async done() {
    await this.pendingPromise;
    this.pendingPromise = null;
    return this;
  }

  // private guardPendingPromise() {
  //   // reverse invariant
  //   if (this.pendingPromise !== null) {
  //     console.trace('Pending promise:', this.pendingPromise);
  //     throw new Error('You should call done() before calling this method');
  //   }
  // }

  // async writeClash(outputDir?: null | string) {
  //   await this.done();

  //   invariant(this.title, 'Missing title');
  //   invariant(this.description, 'Missing description');

  //   return compareAndWriteFile(
  //     this.span,
  //     withBannerArray(
  //       this.title,
  //       this.description,
  //       this.date,
  //       this.clash()
  //     ),
  //     path.join(outputDir ?? OUTPUT_CLASH_DIR, this.type, this.id + '.txt')
  //   );
  // }
  private strategiesWritten = false;

  private guardBeforeWritingToStrategies() {
    if (this.pendingPromise) {
      throw new Error('You should call done() before calling writeToStrategies()');
    }
    if (this.strategiesWritten) {
      throw new Error('Strategies already written');
    }

    this.strategiesWritten = true;

    if (this.strategies.filter(not(false)).length === 0) {
      throw new Error('No strategies to write ' + this.id);
    }
  }

  private writeToStrategies(data: RuleIR) {
    this.guardBeforeWritingToStrategies();
    writeDataToStrategies(data, this.strategies);
  }

  write(): Promise<unknown> {
    return this.parentSpan.traceChildAsync('RuleOutput#' + this.id, async (childSpan) => {
      // pendingPromise is the (untraced) reading + parsing of every source added
      // via addFromRuleset / addFromDomainset, so this is waiting on fs + compute
      await childSpan.traceChildAsync('done', () => this.done(), SpanCategory.Wait);

      const data = childSpan.traceChildSync('dump domain trie', () => this.toIR(), SpanCategory.Compute);

      const title = nullthrow(this.title, 'Missing title');
      const descriptions = nullthrow(this.description, 'Missing description');

      if (this.dataSource.size) {
        descriptions.push(
          '',
          'This file contains data from:'
        );
        appendArrayInPlace(descriptions, Array.from(this.dataSource).sort().map((source) => `  - ${source}`));
      }

      // Big outputs offload everything from punycode to the write onto a worker
      // thread: the payload crosses in a few ms (flat string arrays structured-clone
      // cheaply), the main-thread event loop stays free, and the worker writes
      // synchronously so no completion ever waits on a busy main thread.
      //
      // Only worth doing from the main thread -- tasks that already run entirely on
      // a worker (build-microsoft-cdn, build-cdn-download-conf) are not contending
      // with anything, and must not spawn a nested worker farm.
      if (isMainThread && data.domains.length >= OUTPUT_WORKER_THRESHOLD) {
        this.guardBeforeWritingToStrategies();

        const payload: OutputWorkerPayload = {
          id: this.id,
          title,
          description: descriptions,
          dateMs: this.date.getTime(),
          strategies: this.strategies.map(serializeStrategy),
          data
        };

        return childSpan.traceWorkerChild(
          'write via output worker',
          rawSpan => getBuildWorkerFarm().writeOutput(rawSpan, payload)
        );
      }

      childSpan.traceChildSync('write to strategies', () => this.writeToStrategies(data), SpanCategory.Compute);

      return childSpan.traceChildAsync('output to disk', (childSpan) => {
        const promises: Array<Promise<void>> = [];

        for (let i = 0, len = this.strategies.length; i < len; i++) {
          const strategy = this.strategies[i];
          const filePath = resolveStrategyOutputPath(strategy, this.id);

          promises.push(
            childSpan.traceChildAsync('write ' + strategy.name, (childSpan) => Promise.resolve(
              // Already off the main thread: block on the write instead of handing
              // the completion back through libuv.
              isMainThread
                ? strategy.output(childSpan, title, descriptions, this.date, filePath)
                : strategy.outputInWorker(childSpan, title, descriptions, this.date, filePath)
            // self time here is banner + content hash; compare / writing are traced as children
            ), SpanCategory.Compute)
          );
        }

        return Promise.all(promises);
      });
    });
  }

  async compile(): Promise<Array<string[] | null>> {
    await this.done();
    this.writeToStrategies(this.toIR());

    return this.strategies.reduce<Array<string[] | null>>((acc, strategy) => {
      acc.push(strategy.content);
      return acc;
    }, []);
  }

  withMitmSgmodulePath(moduleName: string | null) {
    if (moduleName) {
      this.withExtraStrategies(new SurgeMitmSgmodule(moduleName));
    }
    return this;
  }
}
