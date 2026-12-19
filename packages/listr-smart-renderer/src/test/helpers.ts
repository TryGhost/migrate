import type {SmartRendererTask} from '../lib/types.js';

export type FakeState = 'pending' | 'completed' | 'failed' | 'skipped' | 'idle';

export interface FakeTaskOptions {
    title?: string;
    output?: unknown;
    state?: FakeState;
    enabled?: boolean;
    subtasks?: SmartRendererTask[] | undefined;
}

/** Builds an object with the parts of a listr2 Task that SmartRenderer reads */
export const fakeTask = ({
    title = 'Task',
    output,
    state = 'idle',
    enabled = true,
    subtasks = []
}: FakeTaskOptions = {}): SmartRendererTask => {
    const task = {
        title,
        output,
        subtasks,
        isEnabled: () => enabled,
        isPending: () => state === 'pending',
        isCompleted: () => state === 'completed',
        hasFailed: () => state === 'failed',
        isSkipped: () => state === 'skipped',
        hasSubtasks: () => (task.subtasks as SmartRendererTask[]).length > 0
    };
    return task as unknown as SmartRendererTask;
};

/**
 * Runs fn while capturing everything written to stdout. fn must be synchronous so the test runner, which reports
 * on stdout, cannot write while stdout is captured.
 */
export const captureStdout = (fn: () => void): string => {
    const originalWrite = process.stdout.write;
    const originalColumns = process.stdout.columns;
    let written = '';
    process.stdout.columns = 200;
    process.stdout.write = ((chunk: string | Uint8Array) => {
        written += chunk.toString();
        return true;
    }) as typeof process.stdout.write;
    try {
        fn();
    } finally {
        process.stdout.write = originalWrite;
        process.stdout.columns = originalColumns;
    }
    return written;
};
