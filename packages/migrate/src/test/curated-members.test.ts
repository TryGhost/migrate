import assert from 'node:assert/strict';
import {describe, it, mock} from 'node:test';
import {copyFile, mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ui} from '@tryghost/pretty-cli';
import fsUtils from '@tryghost/mg-fs-utils';
import source from '../sources/curated-members.js';
import command from '../commands/curated-members.js';
import type {Argv, CommandOption, RunContext, Sywac} from '../lib/types.js';

const fixture = new URL('../../../mg-curated-members-csv/src/test/fixtures/subscribers.csv', import.meta.url);

/** A fresh context, as the command creates one. */
const newContext = (): RunContext => ({errors: [], warnings: []});

async function setup() {
    const directory = await mkdtemp(join(tmpdir(), 'curated-members-cli-'));
    const pathToFile = join(directory, 'subscribers.csv');
    await copyFile(fixture, pathToFile);
    return {
        directory,
        pathToFile,
        options: {
            pathToFile,
            outputPath: directory,
            zip: false,
            limit: 7,
            freeLabel: 'curated-free',
            cache: true,
            renderer: 'silent'
        }
    };
}

/** Remove the fixture directory and the workspace FileCache made under the system temp directory. */
async function cleanUp(directory: string, context: RunContext) {
    if (context.fileCache) {
        await rm(context.fileCache.cacheDir, {recursive: true, force: true});
    }
    await rm(directory, {recursive: true, force: true});
}

describe('Curated members pipeline', () => {
    it('writes batched members CSVs to the output path', async () => {
        const fx = await setup();
        const context = newContext();
        try {
            await source.getTaskRunner(fx.options).run(context);
            assert.deepEqual([...context.outputFiles].sort(), [
                join(fx.directory, 'gh-members-free-batch-1.csv'),
                join(fx.directory, 'gh-members-free-batch-2.csv'),
                join(fx.directory, 'gh-members-free-batch-3.csv')
            ]);
            const csv = (await Promise.all(context.outputFiles.map((path: string) => readFile(path, 'utf8')))).join(
                '\n'
            );
            assert.match(csv, /herroooo@curated\.com/);
            assert.match(csv, /curated-free/);
            assert.equal(context.outputFile, undefined);
        } finally {
            await cleanUp(fx.directory, context);
        }
    });

    it('writes a ZIP to the working directory and clears the cache', async () => {
        const fx = await setup();
        const context = newContext();
        const cwd = process.cwd();
        try {
            process.chdir(fx.directory);
            await source.getTaskRunner({...fx.options, zip: true, cache: false}).run(context);
            assert.ok(context.outputFile.path.startsWith(process.cwd()));
            assert.ok(context.outputFile.size > 0);
            assert.deepEqual(
                (await readdir(process.cwd())).filter(name => name.endsWith('.zip')),
                [context.outputFile.path.split('/').pop()]
            );
            assert.equal(existsSync(context.fileCache.zipDir), false);
        } finally {
            process.chdir(cwd);
            await cleanUp(fx.directory, context);
        }
    });

    it('copies the CSVs to the working directory without an output path', async () => {
        const fx = await setup();
        const context = newContext();
        const cwd = process.cwd();
        try {
            process.chdir(fx.directory);
            await source.getTaskRunner({...fx.options, outputPath: null}).run(context);
            assert.equal(context.outputFiles.length, 3);
            assert.ok(context.outputFiles.every((path: string) => path.startsWith(process.cwd())));
        } finally {
            process.chdir(cwd);
            await cleanUp(fx.directory, context);
        }
    });

    it('records a CSV that cannot be read', async () => {
        const fx = await setup();
        const context = newContext();
        try {
            await assert.rejects(
                source.getTaskRunner({...fx.options, pathToFile: join(fx.directory, 'missing.csv')}).run(context)
            );
            assert.equal(context.errors.length, 1);
        } finally {
            await cleanUp(fx.directory, context);
        }
    });

    it('records batches that cannot be written', async () => {
        const fx = await setup();
        const context = newContext();
        const write = mock.method(fsUtils.FileCache.prototype, 'writeGhostImportFile', async () => {
            throw new Error('batch write failed');
        });
        try {
            await assert.rejects(source.getTaskRunner(fx.options).run(context), /batch write failed/);
            assert.match((context.errors[0] as Error).message, /batch write failed/);
        } finally {
            write.mock.restore();
            await cleanUp(fx.directory, context);
        }
    });

    it('records a ZIP that cannot be written', async () => {
        const fx = await setup();
        const context = newContext();
        const write = mock.method(fsUtils.zip, 'write', async () => {
            throw new Error('zip write failed');
        });
        try {
            await assert.rejects(source.getTaskRunner({...fx.options, zip: true}).run(context), /zip write failed/);
            assert.match((context.errors[0] as Error).message, /zip write failed/);
        } finally {
            write.mock.restore();
            await cleanUp(fx.directory, context);
        }
    });

    it('records CSVs that cannot be copied to the output path', async () => {
        const fx = await setup();
        const context = newContext();
        try {
            await assert.rejects(
                source.getTaskRunner({...fx.options, outputPath: join(fx.directory, 'missing')}).run(context)
            );
            assert.equal((context.errors[0] as {message: string}).message, 'Failed to write CSV files to output path');
        } finally {
            await cleanUp(fx.directory, context);
        }
    });

    it('records a cache that cannot be cleared', async () => {
        const fx = await setup();
        const context = newContext();
        const cwd = process.cwd();
        const empty = mock.method(fsUtils.FileCache.prototype, 'emptyCurrentCacheDir', async () => {
            throw new Error('cache busy');
        });
        try {
            process.chdir(fx.directory);
            await assert.rejects(
                source.getTaskRunner({...fx.options, zip: true, cache: false}).run(context),
                /cache busy/
            );
            assert.match((context.errors[0] as Error).message, /cache busy/);
        } finally {
            empty.mock.restore();
            process.chdir(cwd);
            await cleanUp(fx.directory, context);
        }
    });
});

/** Run the command against a stubbed task runner, returning what it logged. */
async function runCommand(argv: Argv, run: (context: RunContext) => Promise<void>) {
    const runner = mock.method(source, 'getTaskRunner', () => ({run}));
    const info = mock.method(ui.log, 'info', () => {});
    const warn = mock.method(ui.log, 'warn', () => {});
    try {
        await command.run(argv);
        return {
            info: info.mock.calls.map(call => call.arguments.map(String).join(' ')),
            warn: warn.mock.calls.map(call => call.arguments.map(String).join(' ')),
            runner: runner.mock.calls[0].arguments
        };
    } finally {
        runner.mock.restore();
        info.mock.restore();
        warn.mock.restore();
    }
}

describe('Curated members command', () => {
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
        assert.ok(flags.includes('-l, --limit'));
        assert.equal(command.defaults.limit, 50000);
    });

    it('logs progress, adjusted, skipped members and warnings when very verbose', async () => {
        const argv: Argv = {pathToFile: 'subscribers.csv', subs: 'subs.csv', veryVerbose: true};
        const result = await runCommand(argv, async context => {
            context.fileCache = {cacheDir: '/tmp/cache'};
            context.result = {data: ['member'], skip: [{info: 'bad row'}]};
            context.logs = [{info: 'adjusted row'}];
            context.warnings.push('a warning');
        });
        assert.equal(argv.verbose, true);
        assert.deepEqual(result.runner, [argv]);
        assert.deepEqual(result.info, [
            'Migrating from export at subscribers.csv and subs.csv',
            'Done',
            "[ 'member' ]",
            'Cached files can be found at /tmp/cache',
            'Adjusted members due to passed in options:',
            'adjusted row'
        ]);
        assert.deepEqual(result.warn, ['Skipped import: bad row', 'a warning']);
    });

    it('logs only the errors when quiet', async () => {
        const result = await runCommand({pathToFile: 'subscribers.csv'}, async context => {
            context.result = {};
            context.errors.push('broken');
            throw new Error('failed');
        });
        assert.deepEqual(result.info, ['Done with errors broken']);
        assert.deepEqual(result.warn, []);
    });

    it('logs the cache without adjusted members when verbose', async () => {
        const result = await runCommand({pathToFile: 'subscribers.csv', verbose: true}, async context => {
            context.fileCache = {cacheDir: '/tmp/cache'};
            context.result = {};
        });
        assert.deepEqual(result.info, [
            'Migrating from export at subscribers.csv',
            'Done',
            'Cached files can be found at /tmp/cache'
        ]);
    });
});
