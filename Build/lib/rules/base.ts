import { SpanCategory } from '../../trace';
import type { Span } from '../../trace';
import { RuleBuilder } from 'split-tunnel/ir';
import { ingestSurgeDomainset, ingestSurgeRuleset } from 'split-tunnel/ingest/surge';
import { nullthrow } from 'foxts/guard';
import { addArrayElementsToSet } from 'foxts/add-array-elements-to-set';
import type { MaybePromise } from '../misc';
import type { BaseWriteStrategy } from '../writing-strategy/base';
import { SurgeMitmSgmodule } from '../writing-strategy/surge';
import { appendArrayInPlace } from 'foxts/append-array-in-place';
import { outputRuleIR } from './strategy-write-data';

/**
 * Holds the universal rule data (domain, ip, url-regex, etc. etc.)
 * This class is not about format, instead it will call the class that does
 */
export class FileOutput extends RuleBuilder {
  private strategies: BaseWriteStrategy[];

  protected dataSource = new Set<string>();

  private pendingPromise: Promise<unknown> | null = null;

  /**
   * The `RuleOutput#id` span is only opened by write(): between construction and
   * write() this object merely accumulates sources, and that time already belongs
   * to the sibling spans doing the downloading / reading.
   */
  protected readonly parentSpan: Span;

  constructor($span: Span, protected readonly id: string, strategies: BaseWriteStrategy[] = []) {
    super();
    this.parentSpan = $span;
    this.strategies = strategies;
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

  private async addFromDomainsetPromise(source: MaybePromise<AsyncIterable<string> | Iterable<string> | string[]>) {
    const resolved = await source;
    if (Symbol.iterator in resolved) {
      ingestSurgeDomainset(this, resolved);
      return;
    }
    ingestSurgeDomainset(this, await Array.fromAsync(resolved));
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
    const resolved = await source;
    if (Symbol.iterator in resolved) {
      ingestSurgeRuleset(this, resolved);
      return;
    }
    ingestSurgeRuleset(this, await Array.fromAsync(resolved));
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

  write(strategies: BaseWriteStrategy[] = this.strategies): Promise<unknown> {
    return this.parentSpan.traceChildAsync('RuleOutput#' + this.id, async (childSpan) => {
      // pendingPromise is the (untraced) reading + parsing of every source added
      // via addFromRuleset / addFromDomainset, so this is waiting on fs + compute
      await childSpan.traceChildAsync('done', () => this.done(), SpanCategory.Wait);

      if (this.strategiesWritten) {
        throw new Error('Strategies already written');
      }
      this.strategiesWritten = true;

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

      return outputRuleIR(childSpan, {
        id: this.id,
        title,
        description: descriptions,
        date: this.date,
        data,
        strategies
      });
    });
  }

  withMitmSgmodulePath(moduleName: string | null) {
    if (moduleName) {
      this.withExtraStrategies(new SurgeMitmSgmodule(moduleName));
    }
    return this;
  }
}
