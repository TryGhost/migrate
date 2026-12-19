import assert from 'node:assert/strict';
import {describe, it, mock} from 'node:test';
import {mkdtemp, readFile, readdir, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import fsUtils from '@tryghost/mg-fs-utils';
import {ui} from '@tryghost/pretty-cli';
import source from '../sources/mailchimp-members.js';
import command from '../commands/mailchimp-members.js';

const SUBSCRIBED = fileURLToPath(
    new URL('../../../mg-mailchimp-members/src/test/fixtures/subscribed.csv', import.meta.url)
);

async function setup() {
    const directory = await mkdtemp(join(tmpdir(), 'mailchimp-members-cli-'));
    return {
        directory,
        options: {
            pathToCsv: [SUBSCRIBED],
            tmpPath: directory,
            outputPath: directory,
            cacheName: 'test',
            cache: true,
            renderer: 'silent'
        }
    };
}

const csvFiles = async (directory: string) => (await readdir(directory)).filter(name => name.endsWith('.csv'));

/** Run the command with pretty-cli's log silenced, returning what it logged. */
async function runCommand(argv: any) {
    const info = mock.method(ui.log, 'info', () => {});
    const error = mock.method(ui.log, 'error', () => {});
    try {
        await command.run(argv);
        return {
            info: info.mock.calls.map(call => call.arguments.join(' ')),
            errors: error.mock.calls.length
        };
    } finally {
        info.mock.restore();
        error.mock.restore();
    }
}

describe('Mailchimp members source', () => {
    it('writes the members CSV to --outputPath', async () => {
        const fx = await setup();
        try {
            const context: any = {errors: []};
            await source.getTaskRunner({...fx.options}).run(context);
            assert.ok(context.result.length > 0);
            assert.equal(context.result[0].email, 's1@example.com');
            assert.match(context.outputFile.path, /gh-mailchimp-members-\d+\.csv$/);
            const csv = await readFile(context.outputFile.path, 'utf8');
            assert.ok(csv.includes('s1@example.com'));
            assert.equal(context.fileCache.originalName, 'mailchimp-members-test');
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('names the cache after the CSV, and writes to the working directory without --outputPath', async () => {
        const fx = await setup();
        const cwd = process.cwd();
        try {
            process.chdir(fx.directory);
            const context: any = {errors: []};
            await source.getTaskRunner({...fx.options, cacheName: null, outputPath: null}).run(context);
            assert.equal(context.options.cacheName, fsUtils.utils.cacheNameFromPath(SUBSCRIBED));
            assert.deepEqual(await csvFiles(process.cwd()), [context.outputFile.path.split('/').pop()]);
        } finally {
            process.chdir(cwd);
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('uploads the CSV to outputStorage and removes the local copy', async () => {
        const fx = await setup();
        const uploads: any[] = [];
        try {
            const context: any = {errors: []};
            await source
                .getTaskRunner({
                    ...fx.options,
                    outputStorage: {
                        async upload({body, fileName}: {body: Buffer; fileName: string}) {
                            uploads.push({body: body.toString(), fileName});
                            return `https://storage.example/${fileName}`;
                        }
                    }
                })
                .run(context);
            assert.equal(uploads.length, 1);
            assert.equal(uploads[0].fileName, 'gh-mailchimp-members-test.csv');
            assert.ok(uploads[0].body.includes('s1@example.com'));
            assert.equal(context.outputFile.path, 'https://storage.example/gh-mailchimp-members-test.csv');
            assert.deepEqual(await csvFiles(fx.directory), []);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('clears the cache after a run when --cache is false and --zip is true', async () => {
        const fx = await setup();
        try {
            const context: any = {errors: []};
            await source.getTaskRunner({...fx.options, cache: false, zip: true}).run(context);
            await assert.rejects(stat(context.fileCache.cacheDir), /ENOENT/);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('records the error when the cache cannot be cleared', async () => {
        const fx = await setup();
        const empty = mock.method(fsUtils.FileCache.prototype, 'emptyCurrentCacheDir', async () => {
            throw new Error('busy');
        });
        try {
            const context: any = {errors: []};
            await assert.rejects(source.getTaskRunner({...fx.options, cache: false, zip: true}).run(context), /busy/);
            assert.equal(context.errors[0], 'Failed to clear cache');
        } finally {
            empty.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('records the error when the ZIP cannot be read', async () => {
        const fx = await setup();
        try {
            const context: any = {errors: []};
            const missing = join(fx.directory, 'missing.zip');
            await assert.rejects(
                source.getTaskRunner({...fx.options, cacheName: null, pathToZip: missing, pathToCsv: []}).run(context)
            );
            assert.equal(context.options.cacheName, fsUtils.utils.cacheNameFromPath(missing));
            assert.equal(context.errors[0], 'Failed to read CSV file');
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('records the error when the output CSV cannot be written', async () => {
        const fx = await setup();
        const blocker = join(fx.directory, 'blocker');
        await writeFile(blocker, '');
        try {
            const context: any = {errors: []};
            await assert.rejects(source.getTaskRunner({...fx.options, outputPath: join(blocker, 'out')}).run(context));
            assert.equal(context.errors[0], 'Failed to write and upload output file');
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});

describe('Mailchimp members command', () => {
    it('registers every option with sywac and its defaults', () => {
        const flags: string[] = [];
        const sywac: any = {
            option(option: any) {
                flags.push(option.flags);
                return sywac;
            }
        };
        command.setup(sywac);
        assert.ok(flags.includes('--pathToCsv'));
        assert.equal(command.defaults.includeUnsubscribed, true);
        assert.equal(command.defaults.zip, false);
    });

    it('drops empty CSV paths and logs the result when very verbose', async () => {
        const fx = await setup();
        try {
            const argv: any = {...fx.options, pathToCsv: ['', SUBSCRIBED], veryVerbose: true};
            const result = await runCommand(argv);
            assert.deepEqual(argv.pathToCsv, [SUBSCRIBED]);
            assert.equal(argv.verbose, true);
            assert.equal(result.errors, 0);
            assert.equal(result.info[0], 'Done');

            const quiet = await runCommand({...fx.options});
            assert.deepEqual(quiet.info, []);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('logs failures', async () => {
        const fx = await setup();
        try {
            const result = await runCommand({...fx.options, pathToCsv: [join(fx.directory, 'missing.csv')]});
            assert.equal(result.errors, 1);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});
