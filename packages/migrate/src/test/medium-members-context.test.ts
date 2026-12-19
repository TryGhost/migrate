import assert from 'node:assert/strict';
import {describe, it, mock} from 'node:test';
import {mkdtemp, readFile, readdir, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import fsUtils from '@tryghost/mg-fs-utils';
import {ui} from '@tryghost/pretty-cli';
import source from '../sources/medium-members.js';
import command from '../commands/medium-members.js';

/** A listr context, as these tests read it back after a run. */
type Ctx = Record<string, any>;

/** Write a Medium members export to a new directory, and return the options to migrate it. */
async function setup() {
    const directory = await mkdtemp(join(tmpdir(), 'medium-members-'));
    const pathToTxt = join(directory, 'members.txt');
    await writeFile(pathToTxt, 'lorem@example.com\nipsum@example.com\n\ndolor@example.com\n');
    return {
        directory,
        pathToTxt,
        options: {
            pathToTxt,
            tmpPath: directory,
            outputPath: directory,
            cache: true,
            zip: false,
            renderer: 'silent'
        }
    };
}

const csvFiles = async (directory: string) => (await readdir(directory)).filter(name => name.endsWith('.csv'));

describe('Medium members runner', () => {
    it('writes the members CSV to the output path', async () => {
        const fx = await setup();
        try {
            const context: Ctx = {errors: []};
            await source.getTaskRunner(fx.options).run(context);
            assert.equal(context.options.cacheName, 'members');
            assert.deepEqual(
                context.result.map((member: Ctx) => member.email),
                ['lorem@example.com', 'ipsum@example.com', 'dolor@example.com']
            );
            const [file] = await csvFiles(fx.directory);
            assert.equal(context.outputFile.path, join(fx.directory, file));
            const csv = await readFile(context.outputFile.path, 'utf8');
            assert.match(csv, /^email,/);
            assert.match(csv, /dolor@example\.com/);
            assert.deepEqual(context.errors, []);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('uploads the CSV to output storage and removes the local copy', async () => {
        const fx = await setup();
        const uploads: {body: Buffer; fileName: string}[] = [];
        try {
            const context: Ctx = {errors: []};
            await source
                .getTaskRunner({
                    ...fx.options,
                    cacheName: 'named',
                    outputStorage: {
                        async upload(file: {body: Buffer; fileName: string}) {
                            uploads.push(file);
                            return `https://storage.example/${file.fileName}`;
                        }
                    }
                })
                .run(context);
            assert.equal(uploads.length, 1);
            assert.equal(uploads[0].fileName, 'gh-medium-members-named.csv');
            assert.match(uploads[0].body.toString(), /lorem@example\.com/);
            assert.equal(context.outputFile.path, 'https://storage.example/gh-medium-members-named.csv');
            assert.deepEqual(await csvFiles(fx.directory), []);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('writes to the working directory without --outputPath, then clears the cache', async () => {
        const fx = await setup();
        const cwd = process.cwd();
        try {
            process.chdir(fx.directory);
            const context: Ctx = {errors: []};
            await source.getTaskRunner({...fx.options, outputPath: undefined, cache: false, zip: true}).run(context);
            assert.equal((await csvFiles(process.cwd())).length, 1);
            await assert.rejects(stat(context.fileCache.cacheDir), /ENOENT/);
        } finally {
            process.chdir(cwd);
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('records a missing members file', async () => {
        const fx = await setup();
        try {
            const context: Ctx = {errors: []};
            await assert.rejects(
                source.getTaskRunner({...fx.options, pathToTxt: join(fx.directory, 'missing.txt')}).run(context),
                /ENOENT/
            );
            assert.equal(context.errors[0].message, 'Failed to read txt file');
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('records a failed upload', async () => {
        const fx = await setup();
        try {
            const context: Ctx = {errors: []};
            await assert.rejects(
                source
                    .getTaskRunner({
                        ...fx.options,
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

describe('Medium members command', () => {
    it('logs the result of a very verbose run', async () => {
        const fx = await setup();
        const info = mock.method(ui.log, 'info', () => {});
        try {
            const argv: Ctx = {...command.defaults, ...fx.options, veryVerbose: true};
            await command.run(argv);
            assert.equal(argv.verbose, true);
            const messages = info.mock.calls.map(call => String(call.arguments[0]));
            assert.equal(messages[0], 'Done');
            assert.match(messages[1], /lorem@example\.com/);
        } finally {
            info.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('runs quietly', async () => {
        const fx = await setup();
        const info = mock.method(ui.log, 'info', () => {});
        try {
            await command.run({...command.defaults, ...fx.options});
            assert.equal(info.mock.callCount(), 0);
            assert.equal((await csvFiles(fx.directory)).length, 1);
        } finally {
            info.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('logs a failed verbose run', async () => {
        const fx = await setup();
        const info = mock.method(ui.log, 'info', () => {});
        const error = mock.method(ui.log, 'error', () => {});
        try {
            await command.run({
                ...command.defaults,
                ...fx.options,
                pathToTxt: join(fx.directory, 'missing.txt'),
                veryVerbose: true
            });
            assert.equal(info.mock.callCount(), 0);
            assert.match(String(error.mock.calls[0].arguments[0]), /ENOENT/);
        } finally {
            info.mock.restore();
            error.mock.restore();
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
        assert.ok(flags.includes('--pathToTxt'));
    });
});
