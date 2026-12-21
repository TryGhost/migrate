import {Listr} from 'listr2';
import type {ListrRendererFactory, ListrTask} from 'listr2';
import smartRenderer from './smart-renderer.js';
import type {TaskRunner, TaskRunnerOptions} from './types.js';

export default (
    tasks: ListrTask<any, any, any> | ListrTask<any, any, any>[],
    options: TaskRunnerOptions = {}
): TaskRunner => {
    let nonVerboseRenderer = options.renderer || (smartRenderer as unknown as ListrRendererFactory);

    options.renderer = options.verbose ? 'verbose' : nonVerboseRenderer;
    options.exitOnError = options.exitOnError || false;
    options.concurrent = options.concurrent !== undefined ? options.concurrent : 3;

    // Allow a simple flag to be passed in to set "top level" settings
    if (options.topLevel) {
        // Top level tasks should exit on error, subtasks should report errors, not exit entirely
        options.exitOnError = true;
        // Top level tasks should execute one-after-the-other, most subtasks can have some concurrency
        options.concurrent = false;
    }

    return new Listr(tasks, options);
};
