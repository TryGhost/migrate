import assert from 'node:assert/strict';
import {describe, it, mock} from 'node:test';
import {copyFile, mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ui} from '@tryghost/pretty-cli';
import fsUtils from '@tryghost/mg-fs-utils';
import source from '../sources/tinynews-members.js';
import command from '../commands/tinynews-members.js';
import type {Argv, CommandOption, RunContext, Sywac} from '../lib/types.js';

const fixture = new URL('../../../mg-tinynews-members/src/test/fixtures/subs-v1.csv', import.meta.url);

/** A fresh context, as the command creates one. */
const newContext = (): RunContext => ({errors: [], warnings: []});

async function setup() {
    const directory = await mkdtemp(join(tmpdir(), 'tinynews-members-cli-'));
    const pathToFile = join(directory, 'subs-v1.csv');
    await copyFile(fixture, pathToFile);
    return {
        directory,
        pathToFile,
        options: {
            pathToFile,
            tmpPath: directory,
            outputPath: directory,
            cacheName: 'test',
            cache: true,
            renderer: 'silent'
        }
    };
}

/** The CSV files written beside the input. */
const outputCSVs = async (directory: string) =>
    (await readdir(directory)).filter(name => name.startsWith('gh-tinynews-members-'));

describe('Tiny News members pipeline', () => {
    it('writes the members CSV to the output path', async () => {
        const fx = await setup();
        try {
            const context = newContext();
            await source.getTaskRunner(fx.options).run(context);
            assert.equal(context.options.cacheName, 'test');
            assert.equal(context.result.length, 3);
            assert.ok(context.outputFile.path.startsWith(fx.directory));
            const csv = await readFile(context.outputFile.path, 'utf8');
            assert.match(csv, /lorem@example\.com/);
            assert.match(csv, /dolor@example\.com/);
            assert.ok(existsSync(context.fileCache.cacheDir));
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('uploads the CSV to storage, names the cache after the file and clears it', async () => {
        const fx = await setup();
        const uploads: {body: Buffer; fileName: string}[] = [];
        try {
            const context = newContext();
            await source
                .getTaskRunner({
                    ...fx.options,
                    cacheName: null,
                    cache: false,
                    zip: true,
                    outputStorage: {
                        async upload(file: {body: Buffer; fileName: string}) {
                            uploads.push(file);
                            return `https://storage.example/${file.fileName}`;
                        }
                    }
                })
                .run(context);
            assert.equal(context.options.cacheName, 'subs-v1');
            assert.deepEqual(
                uploads.map(upload => upload.fileName),
                ['gh-tinynews-members-subs-v1.csv']
            );
            assert.match(uploads[0].body.toString(), /lorem@example\.com/);
            assert.equal(context.outputFile.path, 'https://storage.example/gh-tinynews-members-subs-v1.csv');
            assert.deepEqual(await outputCSVs(fx.directory), []);
            assert.equal(existsSync(context.fileCache.cacheDir), false);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('writes locally to the working directory when storage is not an object and there is no output path', async () => {
        const fx = await setup();
        const cwd = process.cwd();
        try {
            process.chdir(fx.directory);
            const context = newContext();
            await source.getTaskRunner({...fx.options, outputPath: null, outputStorage: 'not-an-adapter'}).run(context);
            assert.equal((await outputCSVs(process.cwd())).length, 1);
            assert.ok(existsSync(context.outputFile.path));
        } finally {
            process.chdir(cwd);
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('records a CSV that cannot be read', async () => {
        const fx = await setup();
        try {
            const context = newContext();
            await assert.rejects(
                source.getTaskRunner({...fx.options, pathToFile: join(fx.directory, 'missing.csv')}).run(context)
            );
            assert.equal(context.errors[0], 'Failed to read CSV file');
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('records an output file that cannot be written', async () => {
        const fx = await setup();
        const save = mock.method(fsUtils.FileCache.prototype, 'saveFile', async () => {
            throw new Error('disk full');
        });
        try {
            const context = newContext();
            await assert.rejects(source.getTaskRunner(fx.options).run(context), /disk full/);
            assert.equal(context.errors[0], 'Failed to write and upload output file');
        } finally {
            save.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('records a cache that cannot be cleared', async () => {
        const fx = await setup();
        const empty = mock.method(fsUtils.FileCache.prototype, 'emptyCurrentCacheDir', async () => {
            throw new Error('cache busy');
        });
        try {
            const context = newContext();
            await assert.rejects(
                source.getTaskRunner({...fx.options, cache: false, zip: true}).run(context),
                /cache busy/
            );
            assert.equal(context.errors[0], 'Failed to clear cache');
        } finally {
            empty.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});

/** Run the command against a stubbed task runner, returning what it logged. */
async function runCommand(argv: Argv, run: (context: RunContext) => Promise<void>) {
    const runner = mock.method(source, 'getTaskRunner', () => ({run}));
    const info = mock.method(ui.log, 'info', () => {});
    const warn = mock.method(ui.log, 'warn', () => {});
    const error = mock.method(ui.log, 'error', () => {});
    try {
        await command.run(argv);
        return {
            info: info.mock.calls.map(call => call.arguments.join(' ')),
            warn: warn.mock.calls.map(call => call.arguments.join(' ')),
            errors: error.mock.calls.length,
            runner: runner.mock.calls[0].arguments
        };
    } finally {
        runner.mock.restore();
        info.mock.restore();
        warn.mock.restore();
        error.mock.restore();
    }
}

describe('Tiny News members command', () => {
    it('registers every option with sywac', () => {
        const flags: string[] = [];
        const sywac: Sywac = {
            option(option: CommandOption) {
                flags.push(option.flags);
                return sywac;
            }
        };
        command.setup(sywac);
        assert.ok(flags.includes('--pathToFile'));
        assert.ok(flags.includes('--cacheName'));
        assert.equal(command.defaults.cache, true);
    });

    it('logs progress, adjusted members and skipped members when very verbose', async () => {
        const argv: Argv = {pathToFile: 'members.csv', veryVerbose: true};
        const result = await runCommand(argv, async context => {
            context.fileCache = {cacheDir: '/tmp/cache'};
            context.result = {data: ['member'], skip: [{info: 'bad row'}]};
            context.logs = [{info: 'adjusted row'}];
        });
        assert.equal(argv.verbose, true);
        assert.deepEqual(result.runner, [argv]);
        assert.deepEqual(result.info, [
            'Migrating from export at members.csv',
            'Done',
            "[ 'member' ]",
            'Cached files can be found at /tmp/cache',
            'Adjusted members due to passed in options:',
            'adjusted row'
        ]);
        assert.deepEqual(result.warn, ['Skipped import: bad row']);
    });

    it('logs nothing but errors when quiet', async () => {
        const result = await runCommand({pathToFile: 'members.csv'}, async context => {
            context.result = [];
            throw new Error('failed');
        });
        assert.deepEqual(result.info, []);
        assert.deepEqual(result.warn, []);
        assert.equal(result.errors, 1);
    });

    it('logs the cache without adjusted members when verbose', async () => {
        const result = await runCommand({pathToFile: 'members.csv', verbose: true}, async context => {
            context.fileCache = {cacheDir: '/tmp/cache'};
            context.result = [];
        });
        assert.deepEqual(result.info, [
            'Migrating from export at members.csv',
            'Done',
            'Cached files can be found at /tmp/cache'
        ]);
    });
});
