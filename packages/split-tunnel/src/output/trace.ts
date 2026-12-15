import { tracingChannel } from 'node:diagnostics_channel';

export interface WriteIRTraceContext {
  targetCount: number
}

export interface OutputFilesTraceContext {
  targetCount: number,
  sync: boolean
}

export interface TargetTraceContext {
  name: string,
  filePath: string
}

export interface CompareTraceContext {
  filePath: string
}

export interface WriteFileTraceContext {
  filePath: string,
  sync: boolean
}

export const writeIRChannel = tracingChannel<WriteIRTraceContext>('split-tunnel:output:write-ir');
export const outputFilesChannel = tracingChannel<OutputFilesTraceContext>('split-tunnel:output:files');
export const targetChannel = tracingChannel<TargetTraceContext>('split-tunnel:output:target');
export const compareChannel = tracingChannel<CompareTraceContext>('split-tunnel:output:compare');
export const writeFileChannel = tracingChannel<WriteFileTraceContext>('split-tunnel:output:write');
