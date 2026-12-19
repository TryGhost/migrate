import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import SmartRenderer, {makeTaskRunner} from '../index.js';
import makeTaskRunnerDirect from '../lib/task-runner.js';
import type {TaskRunnerOptions} from '../index.js';

describe('Package exports', function () {
    it('Exports SmartRenderer as default and makeTaskRunner by name', function () {
        assert.equal(typeof SmartRenderer, 'function');
        assert.equal(makeTaskRunner, makeTaskRunnerDirect);
    });
});

describe('makeTaskRunner', function () {
    it('Defaults to SmartRenderer, concurrency 3 and not exiting on error', function () {
        const options: TaskRunnerOptions = {};
        makeTaskRunner([], options);

        assert.equal(options.renderer, SmartRenderer);
        assert.equal(options.exitOnError, false);
        assert.equal(options.concurrent, 3);
    });

    it('Keeps a provided renderer, exitOnError and concurrency', function () {
        const options: TaskRunnerOptions = {renderer: 'silent', exitOnError: true, concurrent: false};
        makeTaskRunner([], options);

        assert.equal(options.renderer, 'silent');
        assert.equal(options.exitOnError, true);
        assert.equal(options.concurrent, false);
    });

    it('Uses the verbose renderer when verbose is set', function () {
        const options: TaskRunnerOptions = {verbose: true, renderer: 'silent'};
        makeTaskRunner([], options);

        assert.equal(options.renderer, 'verbose');
    });

    it('Runs top level tasks in sequence and exits on error', function () {
        const options: TaskRunnerOptions = {topLevel: true, concurrent: 5};
        makeTaskRunner([], options);

        assert.equal(options.exitOnError, true);
        assert.equal(options.concurrent, false);
    });

    it('Works without options', function () {
        const runner = makeTaskRunner([]);
        assert.equal(runner.options?.concurrent, 3);
        assert.equal(runner.options?.exitOnError, false);
    });

    it('Returns a Listr that runs the tasks', async function () {
        const order: string[] = [];
        const runner = makeTaskRunner(
            [
                {
                    title: 'One',
                    task: () => {
                        order.push('one');
                    }
                },
                {
                    title: 'Two',
                    task: () => {
                        order.push('two');
                    }
                }
            ],
            {renderer: 'silent', topLevel: true}
        );

        await runner.run();
        assert.deepEqual(order, ['one', 'two']);
    });
});
