import assert from 'node:assert/strict';
import {after, before, describe, it, mock} from 'node:test';
import {mkdir, mkdtemp, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ui} from '@tryghost/pretty-cli';
import command from '../commands/cache.js';

let directory: string;
let cachePath: string | undefined;

before(async () => {
    directory = await mkdtemp(join(tmpdir(), 'migrate-cache-'));
    // The command empties the cache under CACHE_PATH; point it at a scratch directory.
    cachePath = process.env.CACHE_PATH;
    process.env.CACHE_PATH = directory;
});

after(async () => {
    if (cachePath === undefined) {
        delete process.env.CACHE_PATH;
    } else {
        process.env.CACHE_PATH = cachePath;
    }
    await rm(directory, {recursive: true, force: true});
});

/** Run the command with pretty-cli's log silenced, returning what it logged at each level. */
async function runCommand(argv: any) {
    const info = mock.method(ui.log, 'info', () => {});
    const ok = mock.method(ui.log, 'ok', () => {});
    try {
        await command.run(argv);
        return {
            info: info.mock.calls.map(call => String(call.arguments[0])),
            ok: ok.mock.calls.map(call => String(call.arguments[0]))
        };
    } finally {
        info.mock.restore();
        ok.mock.restore();
    }
}

describe('clear-cache command', () => {
    it('registers its options', () => {
        const flags: string[] = [];
        const sywac: any = {
            option(option: any) {
                flags.push(option.flags);
                return sywac;
            }
        };
        command.setup(sywac);
        assert.deepEqual(flags, ['-V --verbose']);
        assert.equal(command.id, 'clear-cache');
        assert.ok('verbose' in command.defaults);
    });

    it('logs an error when there is no cache directory', async () => {
        const result = await runCommand({});
        assert.deepEqual(result.info, [
            `Emptying the directory located at: ${join(directory, 'mg')}/`,
            'Done with errors'
        ]);
        assert.deepEqual(result.ok, []);
    });

    it('deletes cached directories, listing them when verbose', async () => {
        const base = join(directory, 'mg');
        await mkdir(join(base, 'one'), {recursive: true});
        await mkdir(join(base, 'two'), {recursive: true});
        await writeFile(join(base, 'keep.txt'), '');

        const result = await runCommand({verbose: true});
        assert.deepEqual(result.info.slice(1), [`Deleted: ${base}/one`, `Deleted: ${base}/two`]);
        assert.deepEqual(result.ok, ['Deleted 2 files']);
        assert.deepEqual(await readdir(base), ['keep.txt']);

        await mkdir(join(base, 'three'));
        const quiet = await runCommand({});
        assert.equal(quiet.info.length, 1);
        assert.deepEqual(quiet.ok, ['Deleted 1 files']);
    });
});
