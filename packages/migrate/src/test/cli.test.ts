import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {execFile} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import stripeCommand from '../commands/stripe.js';

const run = promisify(execFile);

const CLI = fileURLToPath(new URL('../bin/cli.js', import.meta.url));
const UPDATE_CHECK = fileURLToPath(new URL('../bin/update-check.js', import.meta.url));

// NO_UPDATE_NOTIFIER keeps update-notifier from checking the registry.
const env = {...process.env, NO_UPDATE_NOTIFIER: '1'};

describe('CLI', function () {
    it('prints its version', async function () {
        const packageJSON = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
        const {stdout} = await run(process.execPath, [CLI, '--version'], {env});
        assert.equal(stdout.trim(), packageJSON.version);
    });

    it('lists every group and command in its help', async function () {
        const {stdout} = await run(process.execPath, [CLI, '--help'], {env});
        assert.match(stdout, /Command line utilities for migrating content to Ghost\./);
        assert.match(stdout, /<source or utility>/);
        for (const group of ['Sources:', 'Utilities:', 'Commands:', 'Global Options:']) {
            assert.ok(stdout.includes(group), group);
        }
        for (const command of ['letterdrop', 'libsyn', 'wix-csv', 'mailchimp-members', 'clear-cache', 'json-html']) {
            assert.ok(stdout.includes(command), command);
        }
        assert.ok(stdout.includes(stripeCommand.flags));
        assert.ok(stdout.indexOf('Sources:') < stdout.indexOf('Utilities:'));
        assert.ok(stdout.indexOf('Utilities:') < stdout.indexOf('Commands:'));
    });

    it('checks for updates without printing anything when disabled', async function () {
        const {stdout, stderr} = await run(process.execPath, [UPDATE_CHECK], {env});
        assert.equal(stdout, '');
        assert.equal(stderr, '');
    });
});
