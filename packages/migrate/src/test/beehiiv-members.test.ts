import assert from 'node:assert/strict';
import {describe, it, mock} from 'node:test';
import {mkdtemp, readFile, readdir, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {ui} from '@tryghost/pretty-cli';
import fsUtils from '@tryghost/mg-fs-utils';
import source from '../sources/beehiiv-members.js';
import command from '../commands/beehiiv-members.js';

const CSV = `email,First Name,Last Name,status,tier,created_at,stripe_customer_id,unsubscribed_at
free@example.com,Free,Member,active,free,2023-03-24 10:23:10 UTC,,
paid@example.com,Paid,Member,active,premium,2023-03-24 10:36:47 UTC,cus_1234,
`;

async function setup() {
    const directory = await mkdtemp(join(tmpdir(), 'beehiiv-members-cli-'));
    const pathToCsv = join(directory, 'subscribers.csv');
    await writeFile(pathToCsv, CSV);
    return {
        directory,
        pathToCsv,
        options: {
            pathToCsv,
            tmpPath: directory,
            outputPath: directory,
            cacheName: 'test',
            zip: true,
            cache: true,
            renderer: 'silent'
        }
    };
}

const run = (options: any, context: any = {errors: []}) => source.getTaskRunner(options).run(context);

/** An outputStorage adapter that records what it was given. */
function storage() {
    const uploads: {fileName: string; size: number}[] = [];
    return {
        uploads,
        async upload({body, fileName}: {body: Buffer; fileName: string}) {
            uploads.push({fileName, size: body.length});
            return `https://storage.example/${fileName}`;
        }
    };
}

/** Run the command with pretty-cli's log silenced, returning what it logged. */
async function runCommand(argv: any) {
    const info = mock.method(ui.log, 'info', () => {});
    const error = mock.method(ui.log, 'error', () => {});
    try {
        await command.run(argv);
        return {info: info.mock.calls.length, errors: error.mock.calls.length};
    } finally {
        info.mock.restore();
        error.mock.restore();
    }
}

describe('beehiiv members CSV pipeline', () => {
    it('writes a ZIP of free and paid member CSVs, with any logs', async () => {
        const fx = await setup();
        try {
            const context: any = {errors: [], logs: [{message: 'Updated'}]};
            await run(fx.options, context);
            assert.deepEqual([context.result.free.length, context.result.paid.length], [1, 1]);
            assert.equal(dirname(context.outputFile.path), fx.directory);
            assert.match(context.outputFile.path, /gh-beehiiv-members-test-\d+\.zip$/);
            const files: string[] = [];
            fsUtils.zip.read(context.outputFile.path, name => files.push(name.split('/').pop()!));
            assert.deepEqual(files.sort(), ['gh-members-free.csv', 'gh-members-paid.csv']);
            assert.ok((await readdir(context.fileCache.tmpDir)).some(name => name.endsWith('.logs.json')));
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('names the cache after the CSV without --cacheName, and clears it without --cache', async () => {
        const fx = await setup();
        try {
            const context: any = {errors: []};
            await run({...fx.options, cacheName: undefined, cache: false}, context);
            assert.equal(context.options.cacheName, fsUtils.utils.cacheNameFromPath(fx.pathToCsv));
            await assert.rejects(stat(context.fileCache.cacheDir), /ENOENT/);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('uploads the ZIP to outputStorage and removes the local copy', async () => {
        const fx = await setup();
        try {
            const adapter = storage();
            const context: any = {errors: []};
            await run({...fx.options, outputStorage: adapter}, context);
            assert.deepEqual(
                adapter.uploads.map(upload => upload.fileName),
                ['gh-beehiiv-members-test.zip']
            );
            assert.equal(context.outputFile.path, 'https://storage.example/gh-beehiiv-members-test.zip');
            assert.deepEqual(
                (await readdir(fx.directory)).filter(name => name.endsWith('.zip')),
                []
            );
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('writes the member CSVs to the output path without --zip', async () => {
        const fx = await setup();
        try {
            const context: any = {errors: []};
            await run({...fx.options, zip: false}, context);
            assert.deepEqual(context.outputFiles.sort(), [
                join(fx.directory, 'gh-members-free.csv'),
                join(fx.directory, 'gh-members-paid.csv')
            ]);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('writes one CSV of every member with --outputSingleCSV, locally or to outputStorage', async () => {
        const fx = await setup();
        try {
            const single = {...fx.options, zip: false, outputSingleCSV: true, writeCSV: true};
            const context: any = {errors: []};
            await run(single, context);
            assert.equal(context.allMembers.length, 2);
            assert.equal(context.outputFile.path, join(fx.directory, 'gh-beehiiv-members.csv'));
            const csv = await readFile(context.outputFile.path, 'utf8');
            assert.ok(csv.includes('free@example.com') && csv.includes('paid@example.com'));

            const adapter = storage();
            const uploaded: any = {errors: []};
            await run({...single, outputStorage: adapter}, uploaded);
            assert.deepEqual(
                adapter.uploads.map(upload => upload.fileName),
                ['gh-beehiiv-members-test.csv']
            );
            assert.equal(uploaded.outputFile.path, 'https://storage.example/gh-beehiiv-members-test.csv');
            await assert.rejects(stat(join(fx.directory, 'gh-beehiiv-members.csv')), /ENOENT/);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('writes to the working directory without --outputPath', async () => {
        const fx = await setup();
        const cwd = process.cwd();
        try {
            process.chdir(fx.directory);
            const options = {...fx.options, outputPath: undefined};
            const zipped: any = {errors: []};
            await run(options, zipped);
            assert.equal(dirname(zipped.outputFile.path), process.cwd());
            const files: any = {errors: []};
            await run({...options, zip: false}, files);
            assert.ok(files.outputFiles.every((path: string) => dirname(path) === process.cwd()));
            const single: any = {errors: []};
            await run({...options, zip: false, outputSingleCSV: true, writeCSV: true}, single);
            assert.equal(dirname(single.outputFile.path), process.cwd());
        } finally {
            process.chdir(cwd);
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('records each failing step in ctx.errors', async () => {
        const fx = await setup();
        const failingStorage = {
            upload: async () => {
                throw new Error('upload failed');
            }
        };
        try {
            const unreadable: any = {errors: []};
            await assert.rejects(run({...fx.options, pathToCsv: join(fx.directory, 'missing.csv')}, unreadable));
            assert.equal(unreadable.errors[0], 'Failed to read CSV file');

            const toCSV = mock.method(fsUtils.csv, 'jsonToCSV', () => {
                throw new Error('bad CSV');
            });
            const batching: any = {errors: []};
            try {
                await assert.rejects(run(fx.options, batching), /bad CSV/);
            } finally {
                toCSV.mock.restore();
            }
            assert.equal(batching.errors[0].message, 'Failed to batch files');

            const zipping: any = {errors: []};
            await assert.rejects(run({...fx.options, outputStorage: failingStorage}, zipping), /upload failed/);
            assert.equal(zipping.errors[0].message, 'Failed to write and upload ZIP file');

            const copying: any = {errors: []};
            await assert.rejects(run({...fx.options, zip: false, outputPath: join(fx.directory, 'missing')}, copying));
            assert.equal(copying.errors[0].message, 'Failed to write CSV files to output path');

            const single: any = {errors: []};
            await assert.rejects(
                run(
                    {...fx.options, zip: false, outputSingleCSV: true, writeCSV: true, outputStorage: failingStorage},
                    single
                ),
                /upload failed/
            );
            assert.equal(single.errors[0], 'Failed to write and upload output file');

            const empty = mock.method(fsUtils.FileCache.prototype, 'emptyCurrentCacheDir', async () => {
                throw new Error('busy');
            });
            const clearing: any = {errors: []};
            try {
                await assert.rejects(run({...fx.options, cache: false}, clearing), /busy/);
            } finally {
                empty.mock.restore();
            }
            assert.equal(clearing.errors[0], 'Failed to clear cache');
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});

describe('beehiiv members command', () => {
    it('registers every option with sywac', () => {
        const flags: string[] = [];
        const sywac: any = {
            option(option: any) {
                flags.push(option.flags);
                return sywac;
            }
        };
        command.setup(sywac);
        assert.ok(flags.includes('--pathToCsv'));
        assert.equal(command.defaults.zip, false);
    });

    it('runs a migration, logging more when verbose', async () => {
        const fx = await setup();
        try {
            assert.deepEqual(await runCommand({...fx.options}), {info: 0, errors: 0});
            assert.deepEqual(await runCommand({...fx.options, verbose: true}), {info: 1, errors: 0});
            const argv: any = {...fx.options, veryVerbose: true};
            assert.deepEqual(await runCommand(argv), {info: 2, errors: 0});
            assert.equal(argv.verbose, true);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('logs a failed migration', async () => {
        const fx = await setup();
        try {
            assert.deepEqual(await runCommand({...fx.options, pathToCsv: join(fx.directory, 'missing.csv')}), {
                info: 0,
                errors: 1
            });
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});
