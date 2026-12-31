import assert from 'node:assert/strict';
import {describe, it, mock} from 'node:test';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ui} from '@tryghost/pretty-cli';
import wixCSVCommand from '../commands/wix-csv.js';
import wixCSVSource from '../sources/wix-csv.js';

describe('Wix CSV command', function () {
    it('registers command metadata and defaults', function () {
        assert.equal(wixCSVCommand.id, 'wix-csv');
        assert.equal(wixCSVCommand.flags, 'wix-csv');
        assert.equal(wixCSVCommand.defaults.posts, null);
        assert.equal(wixCSVCommand.defaults.url, null);
        assert.deepEqual(wixCSVCommand.defaults.scrape, ['assets']);
        assert.equal(wixCSVCommand.defaults.includeMainCategory, true);
        assert.equal(wixCSVCommand.defaults.includeCategories, true);
        assert.equal(wixCSVCommand.defaults.includeTags, true);
        assert.equal(wixCSVCommand.defaults.zip, true);
    });

    it('provides the expected source task flow', function () {
        const tasks = wixCSVSource.getFullTaskList({
            scrape: ['none'],
            url: 'https://example.com',
            zip: false,
            cache: true
        });

        assert.deepEqual(
            tasks.map(task => task.title),
            [
                'Initializing Workspace',
                'Fetching content',
                'Map Wix content',
                'Fetch images via AssetScraper',
                'Update links in HTML via LinkFixer',
                'Write Ghost import JSON files',
                'Write Ghost import ZIP'
            ]
        );
    });

    it('uses Wix static media domains for asset matching', async function () {
        const calls: any[] = [];
        const directory = await mkdtemp(join(tmpdir(), 'wix-csv-test-'));
        const ctx: any = {
            options: {
                posts: 'posts.csv',
                scrape: ['assets'],
                url: 'https://example.com',
                tmpPath: null
            },
            errors: [],
            linkFixer: null
        };
        const task: any = {update() {}};
        const OriginalFileCache = wixCSVSource.dependencies.FileCache;
        const OriginalAssetScraper = wixCSVSource.dependencies.AssetScraper;
        const OriginalLinkFixer = wixCSVSource.dependencies.LinkFixer;

        (wixCSVSource.dependencies as any).FileCache = class {
            name: any;
            options: any;

            constructor(name: any, options: any) {
                this.name = name;
                this.options = options;
            }

            get cacheDir() {
                return '/tmp/wix-csv-test';
            }

            get tmpDir() {
                return directory;
            }
        };
        (wixCSVSource.dependencies as any).AssetScraper = class {
            constructor(fileCache: any, options: any) {
                calls.push({fileCache, options});
            }

            async init() {}
        };
        (wixCSVSource.dependencies as any).LinkFixer = class {};

        try {
            await (wixCSVSource.initialize(ctx.options).task as any)(ctx, task);
        } finally {
            wixCSVSource.dependencies.FileCache = OriginalFileCache;
            wixCSVSource.dependencies.AssetScraper = OriginalAssetScraper;
            wixCSVSource.dependencies.LinkFixer = OriginalLinkFixer;
            await ctx.migrateContext?.close();
            await rm(directory, {recursive: true, force: true});
        }

        // AssetScraper escapes domains itself, so they are given as plain URLs.
        assert.deepEqual(calls[0].options.domains, ['http://static.wixstatic.com', 'https://static.wixstatic.com']);
    });
});

/** Run the command with pretty-cli's log silenced, returning what it logged and the exit code it set. */
async function runCommand(argv: any) {
    const info = mock.method(ui.log, 'info', () => {});
    const error = mock.method(ui.log, 'error', () => {});
    try {
        await wixCSVCommand.run(argv);
        return {
            info: info.mock.calls.map(call => call.arguments.join(' ')),
            errors: error.mock.calls.length,
            exitCode: process.exitCode
        };
    } finally {
        info.mock.restore();
        error.mock.restore();
        process.exitCode = undefined;
    }
}

/** A Wix posts CSV with one post published on `date`, and options to migrate it into a temporary directory. */
async function fixture(date = '2025-01-01T00:00:00Z') {
    const directory = await mkdtemp(join(tmpdir(), 'wix-csv-command-'));
    const posts = join(directory, 'posts.csv');
    await mkdir(directory, {recursive: true});
    await writeFile(
        posts,
        `ID,Title,Slug,Author,Published Date,Plain Content\n"one","One","one","Jane Writer","${date}","Body"\n`
    );
    return {
        directory,
        options: {
            posts,
            url: 'https://example.com',
            tmpPath: directory,
            outputPath: directory,
            cacheName: 'test',
            scrape: ['none'],
            zip: false,
            report: true,
            renderer: 'silent'
        }
    };
}

describe('Wix CSV command run', function () {
    it('registers every option with sywac', function () {
        const flags: string[] = [];
        const sywac: any = {
            option(option: any) {
                flags.push(option.flags);
                return sywac;
            }
        };
        wixCSVCommand.setup(sywac);
        assert.ok(flags.includes('--posts'));
        assert.ok(flags.includes('--report'));
    });

    it('runs a migration, trimming the URL and logging the summary and report', async function () {
        const fx = await fixture();
        try {
            const argv: any = {...fx.options, url: 'https://example.com/'};
            const result = await runCommand(argv);
            assert.equal(argv.url, 'https://example.com');
            assert.equal(result.exitCode, undefined);
            assert.match(result.info[0], /^1 imported, 0 skipped, 0 warnings\. Report: .+\.report\.json$/);

            const quiet = await runCommand({...fx.options, report: false});
            assert.deepEqual(quiet.info, ['1 imported, 0 skipped, 0 warnings.']);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('logs failures, sets the exit code and shows the cache when verbose', async function () {
        const fx = await fixture('never');
        try {
            const argv: any = {...fx.options, veryVerbose: true};
            const failed = await runCommand(argv);
            assert.equal(argv.verbose, true);
            assert.equal(failed.exitCode, 1);
            assert.equal(failed.errors, 1);
            assert.match(failed.info.at(-1)!, /^Cached files can be found at /);

            // A run that fails before the cache exists has no cache to show.
            const early = await runCommand({...fx.options, verbose: true, postsPerFile: 0});
            assert.equal(early.exitCode, 1);
            assert.deepEqual(early.info, []);

            // Without --url the posts cannot be mapped.
            const noUrl = await runCommand({...fx.options, url: undefined});
            assert.equal(noUrl.exitCode, 1);
            assert.equal(noUrl.errors, 1);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});
