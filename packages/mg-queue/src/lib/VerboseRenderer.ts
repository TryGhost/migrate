/* eslint-disable no-console */
import chalk from 'chalk';
import type {Renderer, QueueStats, TaskInfo} from './Renderer.js';

export interface VerboseRendererOptions {
    /** Print stack traces, and list every error again at the end. Turn off if you print errors yourself. Default `true`. */
    errorDetails?: boolean;
}

export class VerboseRenderer implements Renderer {
    #errorDetails: boolean;

    constructor(options?: VerboseRendererOptions) {
        this.#errorDetails = options?.errorDetails ?? true;
    }

    #indent(depth: number): string {
        return '  '.repeat(depth);
    }

    onTaskStart(info: TaskInfo): void {
        console.log(`${this.#indent(info.depth)}[STARTING] ${info.title}`);
    }

    onTaskUpdate({depth, title, output}: TaskInfo): void {
        if (output) {
            console.log(`${this.#indent(depth)}[OUTPUT] ${title}: ${output}`);
        }
    }

    onTaskComplete(info: TaskInfo): void {
        console.log(chalk.green(`${this.#indent(info.depth)}[COMPLETED] ${info.title}`));
    }

    onTaskError(info: TaskInfo, error: Error): void {
        console.log(chalk.red(`${this.#indent(info.depth)}[FAILED] ${info.title}`));
        const details = this.#errorDetails ? error.stack || error.message : error.message;
        console.log(`${this.#indent(info.depth)}  ${details}`);
    }

    onTaskSkip(info: TaskInfo): void {
        console.log(chalk.yellow(`${this.#indent(info.depth)}[SKIPPED] ${info.title}`));
    }

    onQueueEnd(stats: QueueStats): void {
        let summary = chalk.green(`Completed: ${stats.completed}`);
        if (stats.skipped > 0) {
            summary += ` | ${chalk.yellow(`Skipped: ${stats.skipped}`)}`;
        }
        summary += ` | ${chalk.red(`Failed: ${stats.errors.length}`)}`;
        console.log(`\n${summary}`);

        if (!this.#errorDetails) {
            return;
        }

        // Output error details
        for (const {title, error} of stats.errors) {
            console.log(chalk.red(`\n✗ ${title}`));
            console.log(`  ${error.stack || error.message}`);
        }
    }
}
