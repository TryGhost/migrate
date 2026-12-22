import {stripVTControlCharacters} from 'node:util';
import {DynamicRenderer, Queue} from '@tryghost/mg-queue';
import type {QueueOptions, Subtasks, TaskContext} from '@tryghost/mg-queue';

/** Run a task which returns subtasks, and throw its error if it fails. */
export const runSubtasks = async (
    getSubtasks: (task: TaskContext) => Subtasks,
    renderer: QueueOptions['renderer'] = 'silent'
) => {
    const queue = new Queue({concurrency: 1, exitOnError: true, renderer});
    const {errors} = await queue.run([{title: 'Download assets', task: async task => getSubtasks(task)}]);
    if (errors.length > 0) {
        throw errors[0].error;
    }
};

const noop = () => {};

/** Run subtasks with live progress, keeping what would be on screen. */
export const createDisplayRunner = (getSubtasks: (task: TaskContext) => Subtasks) => {
    let frame = '';
    let runningTask: TaskContext | undefined;
    const draw = (text: string) => {
        frame = text;
    };
    const renderer = new DynamicRenderer({
        keepOnScreen: true,
        errorDetails: false,
        output: Object.assign(draw, {clear: noop, done: noop})
    });

    return {
        async run() {
            await runSubtasks(task => {
                runningTask = task;
                return getSubtasks(task);
            }, renderer);
            runningTask = undefined;
        },
        /** The lines shown beneath the main task, with `›` for any spinner. */
        getDisplay() {
            // Updates to the main task are drawn at once, rather than on a timer
            runningTask?.update({});
            return stripVTControlCharacters(frame)
                .replace(/[⠁-⣿]/g, '›')
                .split('\n')
                .slice(1)
                .map(line => line.slice(2));
        }
    };
};
