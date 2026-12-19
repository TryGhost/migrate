import chalk from 'chalk';
import logSymbols from 'log-symbols';
import IndentString from 'indent-string';
import elegantSpinner from 'elegant-spinner';
import type {SmartRendererOptions, SmartRendererTask} from './types.js';

const pointer = chalk.yellow('›');
const skipped = chalk.yellow('↓');

const isDefined = <T>(x: T | null | undefined): x is T => x !== null && x !== undefined;

const getSymbol = (task: SmartRendererTask, options: SmartRendererOptions): string => {
    if (!task.spinner) {
        task.spinner = elegantSpinner();
    }

    if (task.isPending()) {
        return options.showSubtasks !== false && (task.subtasks?.length as number) > 0
            ? pointer
            : chalk.yellow(task.spinner());
    }

    if (task.isCompleted()) {
        return logSymbols.success;
    }

    if (task.hasFailed()) {
        return (task.subtasks?.length as number) > 0 ? pointer : logSymbols.error;
    }

    if (task.isSkipped()) {
        return skipped;
    }

    return ' ';
};

// The original code passed '  ' as indent-string's third argument, which expects an options object, so it was
// ignored and every level indents by indent-string's default of one space. Dropping the no-op argument keeps that.
const indentString = (string: string, level: number): string => IndentString(string, level);

/**
 * Outputs the task number in the form 05/10, so that the output doesn't jump around
 */
const taskNumber = (index: number, tasks: ArrayLike<unknown>): string => {
    // Quick and dirty left pad
    let padSize = String(tasks.length).length;
    let padding = Array.from({length: padSize}).join('0');
    let taskNum = `${padding}${index + 1}`.slice(-padSize);

    return `${taskNum}/${tasks.length}`;
};

export {isDefined, getSymbol, indentString, taskNumber};
