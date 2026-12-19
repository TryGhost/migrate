import assert from 'node:assert/strict';
import {describe, it, mock} from 'node:test';
import {mkdtemp, readFile, readdir, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import fsUtils from '@tryghost/mg-fs-utils';
import {ui} from '@tryghost/pretty-cli';
import source from '../sources/substack-members.js';
import command from '../commands/substack-members.js';

/** A listr context, as these tests read it back after a run. */
type Ctx = Record<string, any>;

const SIGNUPS = `email,active_subscription,expiry,email_disabled,prefer_digests,created_at
free@example.com,false,,false,false,2020-01-01T00:00:00.000Z
paid@example.com,true,2030-01-01T00:00:00.000Z,false,false,2020-01-02T00:00:00.000Z
comp@example.com,true,2099-01-01T00:00:00.000Z,false,false,2020-01-03T00:00:00.000Z
gone@deletion-request.substack.com,false,,false,false,2020-01-04T00:00:00.000Z
`;

const SUBSCRIBERS = `email,expiry,email_disabled,prefer_digests,stripe_connected_customer_id,type
paid@example.com,2030-01-01T00:00:00.000Z,false,false,cus_1,paid
comp@example.com,2099-01-01T00:00:00.000Z,false,false,,comp
`;

/** Write Substack signups and subscribers exports to a new directory, and return the options to migrate them. */
async function setup() {
    const directory = await mkdtemp(join(tmpdir(), 'substack-members-'));
    const pathToFile = join(directory, 'signups.csv');
    const subs = join(directory, 'subscribers.csv');
    await writeFile(pathToFile, SIGNUPS);
    await writeFile(subs, SUBSCRIBERS);
    return {
        directory,
        pathToFile,
        options: {
            ...command.defaults,
            pathToFile,
            subs,
            tmpPath: directory,
            outputPath: directory,
            renderer: 'silent'
        } as Ctx
    };
}

const files = async (directory: string, extension: string) =>
    (await readdir(directory)).filter(name => name.endsWith(extension)).sort();

describe('Substack members runner', () => {
    it('writes a CSV per member type in batches', async () => {
        const fx = await setup();
        try {
            const context: Ctx = {errors: []};
            await source.getTaskRunner({...fx.options, limit: 1000}).run(context);
            assert.equal(context.options.cacheName, 'signups');
            assert.deepEqual(await files(fx.directory, '.csv'), [
                'gh-members-comp-batch-1.csv',
                'gh-members-free-batch-1.csv',
                'gh-members-paid-batch-1.csv',
                'signups.csv',
                'subscribers.csv'
            ]);
            assert.deepEqual(context.outputFiles.map((path: string) => path.split('/').pop()).sort(), [
                'gh-members-comp-batch-1.csv',
                'gh-members-free-batch-1.csv',
                'gh-members-paid-batch-1.csv'
            ]);
            const comp = await readFile(join(fx.directory, 'gh-members-comp-batch-1.csv'), 'utf8');
            assert.match(comp, /comp@example\.com/);
            assert.deepEqual(context.errors, []);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('writes to the working directory without --outputPath', async () => {
        const fx = await setup();
        const cwd = process.cwd();
        try {
            process.chdir(fx.directory);
            const context: Ctx = {errors: []};
            await source.getTaskRunner({...fx.options, outputPath: undefined, cacheName: 'cwd'}).run(context);
            assert.equal(context.outputFiles.length, 3);
            assert.ok(context.outputFiles.every((path: string) => path.startsWith(process.cwd())));
        } finally {
            process.chdir(cwd);
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('zips the batches, then clears the cache', async () => {
        const fx = await setup();
        try {
            const context: Ctx = {errors: []};
            await source.getTaskRunner({...fx.options, zip: true, cache: false}).run(context);
            assert.ok((await stat(context.outputFile.path)).size > 0);
            assert.equal((await files(fx.directory, '.zip')).length, 1);
            await assert.rejects(stat(context.fileCache.cacheDir), /ENOENT/);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('zips to the working directory and uploads the ZIP to output storage', async () => {
        const fx = await setup();
        const cwd = process.cwd();
        const uploads: {body: Buffer; fileName: string}[] = [];
        try {
            process.chdir(fx.directory);
            const context: Ctx = {errors: []};
            await source
                .getTaskRunner({
                    ...fx.options,
                    outputPath: undefined,
                    zip: true,
                    outputStorage: {
                        async upload(file: {body: Buffer; fileName: string}) {
                            uploads.push(file);
                            return `https://storage.example/${file.fileName}`;
                        }
                    }
                })
                .run(context);
            assert.deepEqual(
                uploads.map(file => file.fileName),
                ['gh-substack-members-signups.zip']
            );
            assert.ok(uploads[0].body.length > 0);
            assert.equal(context.outputFile.path, 'https://storage.example/gh-substack-members-signups.zip');
            assert.deepEqual(await files(fx.directory, '.zip'), []);
        } finally {
            process.chdir(cwd);
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('writes a single CSV of every member', async () => {
        const fx = await setup();
        try {
            const context: Ctx = {errors: []};
            await source.getTaskRunner({...fx.options, outputSingleCSV: true, writeCSV: true}).run(context);
            assert.equal(context.outputFile.path, join(fx.directory, 'gh-substack-members.csv'));
            const csv = await readFile(context.outputFile.path, 'utf8');
            for (const email of ['free@example.com', 'paid@example.com', 'comp@example.com']) {
                assert.match(csv, new RegExp(email));
            }
            assert.equal(context.allMembers.length, 4);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('uploads a single CSV from the working directory to output storage', async () => {
        const fx = await setup();
        const cwd = process.cwd();
        const uploads: string[] = [];
        try {
            process.chdir(fx.directory);
            const context: Ctx = {errors: []};
            await source
                .getTaskRunner({
                    ...fx.options,
                    outputPath: undefined,
                    outputSingleCSV: true,
                    writeCSV: true,
                    outputStorage: {
                        async upload({fileName}: {fileName: string}) {
                            uploads.push(fileName);
                            return `https://storage.example/${fileName}`;
                        }
                    }
                })
                .run(context);
            assert.deepEqual(uploads, ['gh-substack-members-signups.csv']);
            assert.equal(context.outputFile.path, 'https://storage.example/gh-substack-members-signups.csv');
            assert.deepEqual(await files(fx.directory, 'gh-substack-members.csv'), []);
        } finally {
            process.chdir(cwd);
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('records a missing signups file', async () => {
        const fx = await setup();
        try {
            const context: Ctx = {errors: []};
            await assert.rejects(
                source.getTaskRunner({...fx.options, pathToFile: join(fx.directory, 'missing.csv')}).run(context)
            );
            assert.equal(context.errors[0], 'Failed to read CSV file');
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('records a failure to write the batches', async () => {
        const fx = await setup();
        const write = mock.method(fsUtils.FileCache.prototype, 'writeGhostImportFile', async () => {
            throw new Error('disk full');
        });
        try {
            const context: Ctx = {errors: []};
            await assert.rejects(source.getTaskRunner(fx.options).run(context), /disk full/);
            assert.equal(context.errors[0].message, 'Failed to batch files');
        } finally {
            write.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('records a failure to write the ZIP', async () => {
        const fx = await setup();
        try {
            const context: Ctx = {errors: []};
            await assert.rejects(
                source
                    .getTaskRunner({
                        ...fx.options,
                        zip: true,
                        outputStorage: {
                            upload: async () => {
                                throw new Error('upload failed');
                            }
                        }
                    })
                    .run(context),
                /upload failed/
            );
            assert.equal(context.errors[0].message, 'Failed to write and upload ZIP file');
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('records a failure to copy the batches to the output path', async () => {
        const fx = await setup();
        try {
            const context: Ctx = {errors: []};
            await assert.rejects(
                source.getTaskRunner({...fx.options, outputPath: join(fx.directory, 'missing')}).run(context),
                /ENOENT/
            );
            assert.equal(context.errors[0].message, 'Failed to write CSV files to output path');
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('records a failure to write the single CSV', async () => {
        const fx = await setup();
        try {
            const context: Ctx = {errors: []};
            await assert.rejects(
                source
                    .getTaskRunner({
                        ...fx.options,
                        outputSingleCSV: true,
                        writeCSV: true,
                        outputStorage: {
                            upload: async () => {
                                throw new Error('upload failed');
                            }
                        }
                    })
                    .run(context),
                /upload failed/
            );
            assert.equal(context.errors[0], 'Failed to write and upload output file');
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('records a failure to clear the cache', async () => {
        const fx = await setup();
        const empty = mock.method(fsUtils.FileCache.prototype, 'emptyCurrentCacheDir', async () => {
            throw new Error('cache busy');
        });
        try {
            const context: Ctx = {errors: []};
            await assert.rejects(
                source.getTaskRunner({...fx.options, zip: true, cache: false}).run(context),
                /cache busy/
            );
            assert.equal(context.errors[0], 'Failed to clear cache');
        } finally {
            empty.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});

describe('Substack members command', () => {
    it('logs the result, adjusted members and skipped members of a very verbose run', async () => {
        const fx = await setup();
        const info = mock.method(ui.log, 'info', () => {});
        const warn = mock.method(ui.log, 'warn', () => {});
        try {
            const argv: Ctx = {...fx.options, veryVerbose: true};
            await command.run(argv);
            assert.equal(argv.verbose, true);
            const messages = info.mock.calls.map(call => String(call.arguments[0]));
            assert.equal(messages[0], `Migrating from export at ${fx.pathToFile} and ${fx.options.subs}`);
            assert.equal(messages[1], 'Done');
            // The command inspects `result.data`, which the members result (keyed by member type) does not have.
            assert.equal(messages[2], 'undefined');
            assert.match(messages[3], /^Cached files can be found at /);
            assert.equal(messages[4], 'Adjusted members due to passed in options:');
            assert.ok(messages.slice(5).some(message => message.includes('comp@example.com')));
            assert.deepEqual(
                warn.mock.calls.map(call => call.arguments[0]),
                ['Skipped import: deletion request - skipping: gone@deletion-request.substack.com']
            );
        } finally {
            info.mock.restore();
            warn.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('runs quietly without a subscribers export', async () => {
        const fx = await setup();
        const info = mock.method(ui.log, 'info', () => {});
        const warn = mock.method(ui.log, 'warn', () => {});
        try {
            await command.run({...fx.options, subs: null, verbose: false});
            assert.equal(info.mock.callCount(), 0);
            assert.equal(warn.mock.callCount(), 1);
        } finally {
            info.mock.restore();
            warn.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('logs a failed run', async () => {
        const fx = await setup();
        const info = mock.method(ui.log, 'info', () => {});
        const warn = mock.method(ui.log, 'warn', () => {});
        const error = mock.method(ui.log, 'error', () => {});
        const write = mock.method(fsUtils.FileCache.prototype, 'writeGhostImportFile', async () => {
            throw new Error('disk full');
        });
        try {
            await command.run({...fx.options, subs: null, verbose: true});
            assert.match(String(error.mock.calls[0].arguments[0]), /disk full/);
            assert.deepEqual(
                info.mock.calls.map(call => String(call.arguments[0]).split(' at ')[0]),
                [
                    'Migrating from export',
                    'Cached files can be found',
                    'Adjusted members due to passed in options:',
                    'deletion request - skipping: gone@deletion-request.substack.com'
                ]
            );
        } finally {
            info.mock.restore();
            warn.mock.restore();
            error.mock.restore();
            write.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('registers its options with sywac', () => {
        const flags: string[] = [];
        const sywac = {
            option(option: {flags: string}) {
                flags.push(option.flags);
                return sywac;
            }
        };
        command.setup(sywac);
        assert.ok(flags.includes('--pathToFile'));
    });
});
