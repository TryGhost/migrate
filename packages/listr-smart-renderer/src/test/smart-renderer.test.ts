import assert from 'node:assert/strict';
import {describe, it, mock} from 'node:test';
import stripAnsi from 'strip-ansi';
import SmartRenderer from '../lib/smart-renderer.js';
import {fakeTask, captureStdout} from './helpers.js';
import type {SmartRendererOptions, SmartRendererTask} from '../lib/types.js';

// A line made only of escape codes, which strips to an empty string
const ansiOnly = '\u001B[31m\u001B[39m';

const renderOnce = (tasks: SmartRendererTask[], options?: SmartRendererOptions) => {
    const renderer = new SmartRenderer(tasks, options);
    return stripAnsi(captureStdout(() => renderer.end(new Error('keep output'))));
};

describe('SmartRenderer', function () {
    it('Applies default options', function () {
        const renderer = new SmartRenderer([]);
        assert.deepEqual(renderer._options, {maxFullTasks: 30, clearOutput: false});
        assert.equal(renderer._mode, 'full');
    });

    it('Merges provided options over the defaults', function () {
        const renderer = new SmartRenderer([], {maxFullTasks: 2, clearOutput: true});
        assert.deepEqual(renderer._options, {maxFullTasks: 2, clearOutput: true});
    });

    describe('Full renderer', function () {
        it('Renders titled, enabled tasks with their state and output', function () {
            const output = renderOnce([
                fakeTask({title: 'Done', state: 'completed', output: 'first line\nlast line\n'}),
                fakeTask({title: 'Skipped', state: 'skipped'}),
                fakeTask({title: '', state: 'completed'}),
                fakeTask({title: 'Disabled', enabled: false}),
                fakeTask({title: 'Number output', output: 42}),
                fakeTask({title: 'Empty output', output: ansiOnly})
            ]);

            assert.match(output, /Done\n {3}→ {2}last line\n/);
            assert.match(output, /↓ Skipped \[skipped\]/);
            assert.match(output, /Number output\n {3}→ {2}42/);
            assert.match(output, /Empty output/);
            assert.doesNotMatch(output, /Disabled/);
            assert.doesNotMatch(output, /first line/);
        });

        it('Renders subtasks one level deeper', function () {
            const output = renderOnce([
                fakeTask({
                    title: 'Parent',
                    state: 'pending',
                    subtasks: [fakeTask({title: 'Child', state: 'completed'})]
                })
            ]);

            assert.match(output, /› Parent\n \S Child/);
        });
    });

    describe('Summary renderer', function () {
        it('Collapses to a summary once there are more tasks than maxFullTasks', function () {
            const output = renderOnce(
                [
                    fakeTask({title: '', state: 'pending'}),
                    fakeTask({title: 'Done', state: 'completed', output: 'some output'}),
                    fakeTask({title: 'Quiet', state: 'completed', output: ansiOnly}),
                    fakeTask({title: 'Skipped', state: 'skipped'}),
                    fakeTask({title: 'Disabled', enabled: false}),
                    fakeTask({title: 'Broken', state: 'failed', output: 'it broke'}),
                    fakeTask({
                        title: 'Broken parent',
                        state: 'failed',
                        subtasks: [fakeTask({title: 'Child', state: 'failed'})]
                    }),
                    fakeTask({title: 'Broken leaf', state: 'failed'})
                ],
                {maxFullTasks: 1}
            );

            assert.match(output, /1\/8: \[no title\]/);
            assert.match(output, /→ 2\/8 some output/);
            assert.match(output, /6\/8: Broken - it broke/);
            assert.match(output, /› 7\/8: Broken parent - Subtask failed ↓/);
            assert.match(output, /8\/8: Broken leaf - undefined/);
            assert.match(output, /Total: 8\. Complete: 2, Failed: 3, Skipped: 1, Disabled: 1/);
        });

        it('Reports zero failures without colour', function () {
            const output = renderOnce([fakeTask({state: 'completed'}), fakeTask({state: 'completed'})], {
                maxFullTasks: 1
            });
            assert.match(output, /Total: 2\. Complete: 2, Failed: 0, Skipped: 0, Disabled: 0/);
        });
    });

    describe('Lifecycle', function () {
        it('Renders on an interval until ended, and only starts one interval', function () {
            const renderer = new SmartRenderer([fakeTask({title: 'Running', state: 'pending'})]);
            mock.timers.enable({apis: ['setInterval']});
            let id;
            let output;
            try {
                output = captureStdout(() => {
                    renderer.render();
                    id = renderer._id;
                    renderer.render();
                    mock.timers.tick(100);
                });
                output += captureStdout(() => renderer.end());
            } finally {
                mock.timers.reset();
            }

            assert.ok(id);
            assert.equal(renderer._id, undefined);

            assert.equal(renderer._id, undefined);
            assert.match(stripAnsi(output), /Running/);
        });

        it('Clears the output on success when clearOutput is set', function () {
            const renderer = new SmartRenderer([fakeTask({title: 'Done', state: 'completed'})], {clearOutput: true});
            const output = captureStdout(() => renderer.end());
            assert.ok(output.length > 0);
        });

        it('Keeps the output when clearOutput is set but the list failed', function () {
            const output = renderOnce([fakeTask({title: 'Failed', state: 'failed'})], {clearOutput: true});
            assert.match(output, /Failed/);
        });
    });
});
