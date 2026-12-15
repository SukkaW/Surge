import { workerJob } from '../../trace';
import type { RawSpan, WorkerJobResult } from '../../trace';
import { writePresetInWorker } from './output';
import type { OutputWorkerPayload } from './output';

/**
 * The off-main-thread half of rule output. Everything from "raw collections"
 * to "bytes on disk" happens here via split-tunnel/output in sync mode.
 */
export function writeOutput(rawSpan: RawSpan | undefined, payload: OutputWorkerPayload): Promise<WorkerJobResult<void>> {
  return workerJob(rawSpan, (span) => writePresetInWorker(span, payload));
}
