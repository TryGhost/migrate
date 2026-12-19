import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import chalk from 'chalk';
import logSymbols from 'log-symbols';
import {getSymbol, indentString, isDefined} from '../lib/utils.js';
import {fakeTask} from './helpers.js';

const pointer = chalk.yellow('›');

describe('getSymbol', function () {
    it('Creates a spinner once and reuses it', function () {
        const task = fakeTask({state: 'pending'});
        getSymbol(task, {});
        const spinner = task.spinner;
        assert.equal(typeof spinner, 'function');
        getSymbol(task, {});
        assert.equal(task.spinner, spinner);
    });

    it('Shows a pointer for pending tasks with subtasks', function () {
        assert.equal(getSymbol(fakeTask({state: 'pending', subtasks: [fakeTask()]}), {}), pointer);
    });

    it('Shows the spinner for pending tasks when subtasks are hidden or absent', function () {
        assert.notEqual(
            getSymbol(fakeTask({state: 'pending', subtasks: [fakeTask()]}), {showSubtasks: false}),
            pointer
        );
        assert.notEqual(getSymbol(fakeTask({state: 'pending', subtasks: []}), {}), pointer);
        assert.notEqual(getSymbol(fakeTask({state: 'pending', subtasks: undefined}), {}), pointer);
    });

    it('Shows a tick for completed tasks', function () {
        assert.equal(getSymbol(fakeTask({state: 'completed'}), {}), logSymbols.success);
    });

    it('Shows a pointer for failed tasks with subtasks, otherwise a cross', function () {
        assert.equal(getSymbol(fakeTask({state: 'failed', subtasks: [fakeTask()]}), {}), pointer);
        assert.equal(getSymbol(fakeTask({state: 'failed', subtasks: undefined}), {}), logSymbols.error);
    });

    it('Shows an arrow for skipped tasks and a space otherwise', function () {
        assert.equal(getSymbol(fakeTask({state: 'skipped'}), {}), chalk.yellow('↓'));
        assert.equal(getSymbol(fakeTask(), {}), ' ');
    });
});

describe('indentString', function () {
    it('Indents by one space per level', function () {
        assert.equal(indentString('a\nb', 2), '  a\n  b');
        assert.equal(indentString('a', 1), ' a');
    });
});

describe('isDefined', function () {
    it('Treats only null and undefined as undefined', function () {
        assert.equal(isDefined(null), false);
        assert.equal(isDefined(undefined), false);
        assert.equal(isDefined(0), true);
        assert.equal(isDefined(''), true);
    });
});
