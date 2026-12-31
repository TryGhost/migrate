/* eslint-disable no-console */
import {StringDecoder} from 'node:string_decoder';
import {createLogUpdate} from 'log-update';
import chalk from 'chalk';
import type {Renderer, QueueStats, TaskInfo} from './Renderer.js';

const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

// Lists longer than this are only redrawn on a timer, as redrawing them for every change would be slow
const MAX_INSTANT_TASKS = 100;

interface RunningTask extends TaskInfo {
    status: 'pending' | 'running' | 'completed' | 'skipped' | 'failed';
}

interface SubtaskCounts {
    total?: number;
    completed: number;
    failed: number;
    skipped: number;
}

/**
 * The subset of `log-update` this renderer drives. Injectable so tests can capture
 * output instead of writing ANSI escapes to the real `process.stdout`: raw writes
 * there corrupt the `node --test` IPC stream (each test file reports results to its
 * parent over stdout), which surfaces intermittently as
 * "Unable to deserialize cloned data due to invalid or unsupported version".
 */
export interface LiveOutput {
    (text: string): void;
    clear(): void;
    done(): void;
    /** Write the final frame in full, even if it is taller than the terminal. */
    persist?(text: string): void;
}

/** Somewhere other code writes while the live output is showing. */
export type SharedStream = Pick<NodeJS.WriteStream, 'write' | 'isTTY'>;

export interface DynamicRendererOptions {
    keepOnScreen?: boolean;
    /** Live-updating output sink. Defaults to `log-update` bound to `process.stdout`. */
    output?: LiveOutput;
    /**
     * Streams to watch for other output, which is moved above the live output rather than breaking it. Defaults to
     * `process.stdout` and `process.stderr`, or none with a custom `output`.
     */
    streams?: SharedStream[];
    /**
     * Print stack traces at the end. Turn off if you print errors yourself: with `keepOnScreen`, failed tasks then stay
     * on screen with their messages instead. Default `true`.
     */
    errorDetails?: boolean;
    /**
     * How many levels of tasks count their finished subtasks in a line beneath them while they run. Default `1`, for
     * top-level tasks only. Use `0` for none, or `Infinity` for every task with subtasks.
     */
    statusLineLevels?: number;
}

export class DynamicRenderer implements Renderer {
    #running: Map<string, RunningTask> = new Map();
    #completed = 0;
    #failed = 0;
    #skipped = 0;
    #frameIndex = 0;
    #interval: ReturnType<typeof setInterval> | null = null;
    #keepOnScreen: boolean;
    #persistentMode = false;
    #output: LiveOutput;
    #streams: SharedStream[];
    #errorDetails: boolean;
    #statusLineLevels: number;
    #subtaskCounts: Map<string, SubtaskCounts> = new Map();
    #isDrawing = false;
    #restoreStreams: (() => void)[] = [];

    constructor(options?: DynamicRendererOptions) {
        this.#keepOnScreen = options?.keepOnScreen ?? false;
        this.#output = options?.output ?? createLogUpdate(process.stdout);
        this.#streams = options?.streams ?? (options?.output ? [] : [process.stdout, process.stderr]);
        this.#errorDetails = options?.errorDetails ?? true;
        this.#statusLineLevels = options?.statusLineLevels ?? 1;
    }

    #taskKey(info: TaskInfo): string {
        if (info.taskId !== undefined) {
            return String(info.taskId);
        }

        return `${info.depth}:${info.parentTitle ?? ''}:${info.title}`;
    }

    onTaskPending(info: TaskInfo): void {
        if (!this.#keepOnScreen || info.depth > 0) {
            return;
        }

        // Nothing is drawn until a task starts, so the first frame lists them all
        this.#persistentMode = true;
        this.#setTask(info, 'pending');
    }

    onTaskStart(info: TaskInfo): void {
        this.#setTask(info, 'running');
        this.#startInterval();
        this.#renderStep(info);
    }

    onTaskUpdate(info: TaskInfo): void {
        this.#setTask(info, 'running');
        this.#renderStep(info);
    }

    onSubtasksStart(info: TaskInfo, total?: number): void {
        if (info.depth < this.#statusLineLevels) {
            this.#subtaskCounts.set(this.#taskKey(info), {total, completed: 0, failed: 0, skipped: 0});
        }
    }

    onTaskComplete(info: TaskInfo): void {
        this.#finishTask(info, 'completed');
        this.#completed += 1;
    }

    onTaskError(info: TaskInfo, error: Error): void {
        // Parents fail with their subtask's error, which is already shown beneath them
        const hasFailedSubtask = [...this.#running.values()].some(
            ({status, parentId}) => status === 'failed' && parentId !== undefined && parentId === info.taskId
        );
        const output = this.#errorDetails || hasFailedSubtask ? info.output : error.message;
        this.#finishTask({...info, output}, 'failed');
        this.#failed += 1;
    }

    onTaskSkip(info: TaskInfo): void {
        this.#finishTask(info, 'skipped');
        this.#skipped += 1;
    }

    #setTask(info: TaskInfo, status: RunningTask['status']): void {
        this.#running.set(this.#taskKey(info), {...info, status});
    }

    #finishTask(info: TaskInfo, status: 'completed' | 'skipped' | 'failed'): void {
        this.#subtaskCounts.delete(this.#taskKey(info));
        const siblings = this.#subtaskCounts.get(String(info.parentId));
        if (siblings) {
            siblings[status] += 1;
        }

        const isKept = info.depth === 0 || info.keepOnScreen || (status === 'failed' && !this.#errorDetails);
        if (this.#persistentMode && isKept) {
            this.#setTask(info, status);
        } else {
            this.#running.delete(this.#taskKey(info));
        }
    }

    /** Draw changes to top-level tasks at once, as one that blocks the event loop would stop the timer drawing them. */
    #renderStep({depth}: TaskInfo): void {
        if (this.#persistentMode && depth === 0 && this.#running.size <= MAX_INSTANT_TASKS) {
            this.#render();
        }
    }

    onQueueEnd(stats: QueueStats): void {
        this.#stopInterval();
        this.#draw(() => {
            if (!this.#persistentMode) {
                this.#output.clear();
                return;
            }
            const text = this.#getFrame();
            if (this.#output.persist) {
                this.#output.persist(text);
            } else {
                this.#output(text);
            }
            this.#output.done();
        });
        this.#restoreStreams.splice(0).forEach(restore => restore());

        if (!this.#persistentMode) {
            let summary = chalk.green(`✓ ${stats.completed}`);
            if (stats.skipped > 0) {
                summary += ` | ${chalk.yellow(`⊘ ${stats.skipped}`)}`;
            }
            if (stats.errors.length > 0) {
                summary += ` | ${chalk.red(`✗ ${stats.errors.length} failed`)}`;
            }
            console.log(summary);
        }

        if (!this.#errorDetails) {
            return;
        }

        // Output error details
        for (const {title, error} of stats.errors) {
            console.log(chalk.red(`\n✗ ${title}`));
            console.log(`  ${error.stack || error.message}`);
        }
    }

    #startInterval(): void {
        if (this.#interval) {
            return;
        }
        this.#watchStreams();
        this.#render(); // Immediate first render
        this.#interval = setInterval(() => {
            this.#frameIndex = (this.#frameIndex + 1) % SPINNER_FRAMES.length;
            this.#render();
        }, 100);
    }

    #stopInterval(): void {
        if (this.#interval) {
            clearInterval(this.#interval);
            this.#interval = null;
        }
    }

    /** Write to the terminal without it being taken for other output. */
    #draw(write: () => void): void {
        this.#isDrawing = true;
        try {
            write();
        } finally {
            this.#isDrawing = false;
        }
    }

    /** Move anything else written to the terminal, such as warnings, above the live output. */
    #watchStreams(): void {
        for (const stream of this.#streams.filter(({isTTY}) => isTTY)) {
            const original = stream.write;
            const write = original.bind(stream) as (...args: unknown[]) => boolean;
            const decoder = new StringDecoder();
            let unfinishedLine = '';

            stream.write = ((chunk: string | Uint8Array, ...args: unknown[]) => {
                if (this.#isDrawing) {
                    return write(chunk, ...args);
                }
                const text = unfinishedLine + (typeof chunk === 'string' ? chunk : decoder.write(Buffer.from(chunk)));
                const end = text.lastIndexOf('\n') + 1;
                unfinishedLine = text.slice(end);
                if (end > 0) {
                    this.#draw(() => {
                        this.#output.clear();
                        write(text.slice(0, end));
                    });
                    this.#render();
                }
                const callback = args.at(-1);
                if (typeof callback === 'function') {
                    process.nextTick(callback);
                }
                return true;
            }) as typeof stream.write;

            this.#restoreStreams.push(() => {
                stream.write = original;
                if (unfinishedLine) {
                    write(unfinishedLine);
                }
            });
        }
    }

    #render(): void {
        this.#draw(() => this.#output(this.#getFrame()));
    }

    /** Such as `123 of 895 completed - 3 failed`, for a running task with subtasks. */
    #getStatusLine(key: string): string | null {
        const counts = this.#subtaskCounts.get(key);
        if (!counts || counts.total === 0) {
            return null;
        }
        const {total, completed, failed, skipped} = counts;
        return [
            chalk.green(total === undefined ? `${completed} completed` : `${completed} of ${total} completed`),
            failed > 0 && chalk.red(`${failed} failed`),
            skipped > 0 && chalk.yellow(`${skipped} skipped`)
        ]
            .filter(Boolean)
            .join(chalk.gray(' - '));
    }

    #getFrame(): string {
        const spinner = SPINNER_FRAMES[this.#frameIndex];
        const lines: string[] = [];
        const children = new Map<string, [string, RunningTask][]>();
        const roots: [string, RunningTask][] = [];

        // Group by parent. IDs tell apart parents with the same title, which events without IDs can't
        const keysByTitle = new Map([...this.#running].map(([key, task]) => [task.title, key]));
        for (const entry of this.#running) {
            const [, {parentId, parentTitle}] = entry;
            const parentKey = parentId === undefined ? keysByTitle.get(parentTitle ?? '') : String(parentId);
            if (parentKey !== undefined && this.#running.has(parentKey)) {
                children.set(parentKey, [...(children.get(parentKey) ?? []), entry]);
            } else {
                roots.push(entry);
            }
        }

        const addLines = ([key, task]: [string, RunningTask]) => {
            const indent = '  '.repeat(task.depth);
            if (task.status === 'completed') {
                lines.push(chalk.green(`${indent}✓ ${task.title}`));
            } else if (task.status === 'pending') {
                lines.push(chalk.gray(`${indent}- ${task.title}`));
            } else if (task.status === 'skipped') {
                lines.push(chalk.yellow(`${indent}⊘ ${task.title}`));
            } else if (task.status === 'failed') {
                lines.push(chalk.rgb(255, 165, 0)(`${indent}! ${task.title}`));
            } else {
                lines.push(`${indent}${spinner} ${task.title}`);
            }
            if (task.output) {
                lines.push(chalk.gray(`${indent}  → ${task.output.split('\n')[0]}`));
            }
            children.get(key)?.forEach(addLines);
            const statusLine = this.#getStatusLine(key);
            if (statusLine) {
                lines.push(`${indent}  ${statusLine}`);
            }
        };

        // Subtasks whose parent has already completed come last
        roots.filter(([, task]) => task.depth === 0).forEach(addLines);
        roots.filter(([, task]) => task.depth > 0).forEach(addLines);

        // With `keepOnScreen`, the tasks themselves show what has finished
        if (this.#persistentMode) {
            return lines.join('\n');
        }

        // Keeps the line count stable, which reduces flicker
        let status = chalk.green(`✓ ${this.#completed}`);
        if (this.#skipped > 0) {
            status += ` | ${chalk.yellow(`⊘ ${this.#skipped}`)}`;
        }
        if (this.#failed > 0) {
            status += ` | ${chalk.red(`✗ ${this.#failed}`)}`;
        }
        lines.push(status);

        return lines.join('\n');
    }
}
