import { tracingChannel } from 'node:diagnostics_channel';
import type { RuleSet } from '../ruleset.ts';

export const TRACE_CHANNELS = {
  buildIR: 'split-tunnel:build-ir',
  emit: 'split-tunnel:emit',
  compare: 'split-tunnel:compare',
  write: 'split-tunnel:write'
} as const;

export interface BuildIRTraceContext {
  readonly ruleSet: RuleSet
}

export interface EmitTraceContext {
  readonly backend: string,
  readonly format: string
}

export interface CompareTraceContext {
  readonly filePath: string
}

export interface WriteFileTraceContext {
  readonly filePath: string
}

export const buildIRChannel = tracingChannel<BuildIRTraceContext>(TRACE_CHANNELS.buildIR);
export const emitChannel = tracingChannel<EmitTraceContext>(TRACE_CHANNELS.emit);
export const compareChannel = tracingChannel<CompareTraceContext>(TRACE_CHANNELS.compare);
export const writeFileChannel = tracingChannel<WriteFileTraceContext>(TRACE_CHANNELS.write);
