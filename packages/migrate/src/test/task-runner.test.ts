import assert from 'node:assert/strict';
import {it} from 'node:test';
import {DynamicRenderer} from '@tryghost/mg-queue';
import {makeTaskRunner} from '../lib/utilities/task-runner.js';
import {createRecorder} from './helpers/record-runner.js';
import type {Task} from '../lib/types.js';

it('runs enabled tasks in order with one context, and stops at the first error', async () => {
    const {renderer, tasks} = createRecorder();
    const order: string[] = [];
    const add = (name: string, extra: Partial<Task> = {}): Task => ({
        title: name,
        task: ctx => {
            ctx.last = name;
            order.push(name);
        },
        ...extra
    });
    const failure = new Error('Failed');
    const steps = [
        add('first'),
        add('disabled', {enabled: () => false}),
        add('enabled', {enabled: () => true}),
        add('skipped', {skip: ctx => ctx.last === 'enabled'}),
        add('not skipped', {skip: () => false})
    ];

    const context = await makeTaskRunner(steps, {renderer}).run();
    assert.deepEqual(context, {errors: [], warnings: [], last: 'not skipped'});
    assert.deepEqual(order, ['first', 'enabled', 'not skipped']);
    assert.deepEqual(
        tasks.map(({title, status}) => [title, status]),
        [
            ['first', 'completed'],
            ['enabled', 'completed'],
            ['skipped', 'skipped'],
            ['not skipped', 'completed']
        ]
    );

    order.length = 0;
    const failing = add('failing', {
        task: () => {
            throw failure;
        }
    });
    await assert.rejects(
        makeTaskRunner([add('first'), failing, add('last')], {renderer: 'silent'}).run({}),
        error => error === failure
    );
    assert.deepEqual(order, ['first']);
});

it('logs each step when verbose or not in a terminal, and shows live progress in one', async t => {
    const {isTTY} = process.stdout;
    t.after(() => {
        process.stdout.isTTY = isTTY;
    });
    const logged: string[] = [];
    t.mock.method(console, 'log', (line: string) => logged.push(line));
    const live = t.mock.method(DynamicRenderer.prototype, 'onTaskStart', () => {});
    // Only the choice of renderer matters here, and live output would corrupt the test runner's own
    t.mock.method(DynamicRenderer.prototype, 'onTaskPending', () => {});
    t.mock.method(DynamicRenderer.prototype, 'onQueueEnd', () => {});
    for (const [tty, options, expected] of [
        [true, {verbose: true}, 'verbose'],
        [true, {verbose: true, renderer: 'silent'}, 'verbose'],
        [false, {}, 'verbose'],
        [true, {}, 'live'],
        [true, {renderer: 'silent'}, 'silent']
    ] as const) {
        logged.length = 0;
        live.mock.resetCalls();
        process.stdout.isTTY = tty;
        await makeTaskRunner([{title: 'Step', task: () => {}}], options).run();
        assert.equal(logged.includes('[STARTING] Step'), expected === 'verbose');
        assert.equal(live.mock.callCount() > 0, expected === 'live');
    }
});
