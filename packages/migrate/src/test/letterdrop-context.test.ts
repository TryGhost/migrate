import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it, mock} from 'node:test';
import {mkdtemp, readFile, readdir, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {Readable} from 'node:stream';
import nock from 'nock';
import fsUtils from '@tryghost/mg-fs-utils';
import {MigrateContext} from '@tryghost/mg-context';
import AssetScraper from '@tryghost/mg-assetscraper-db';
import {ui} from '@tryghost/pretty-cli';
import source from '../sources/letterdrop.js';
import command from '../commands/letterdrop.js';

const TOKEN = 'test-token';
const SITE = 'https://example.com';

const post = (id: any, extra = {}) => ({
    id,
    title: `Post ${id}`,
    subtitle: `Subtitle ${id}`,
    body: `<p>Read <a href="${SITE}/c/post-2">the next post</a></p>`,
    author: {name: 'Jane Doe', avatar: `${SITE}/jane.jpg`},
    tags: ['News'],
    coverImage: '',
    slug: `post-${id}`,
    url: `${SITE}/p/post-${id}`,
    metaTitle: `Meta ${id}`,
    metaDescription: '',
    publishedOn: '2023-01-02T03:04:05.000Z',
    updated: '2023-01-03T03:04:05.000Z',
    ...extra
});

/** Serve pages of posts as the Letterdrop posts API, 20 per page, and return the requested offsets. */
function letterdrop(pages: any) {
    const requests: any[] = [];
    nock('https://app.letterdrop.com')
        .persist()
        .post('/api/v1/posts')
        .reply(async (request: any) => {
            const form = new URLSearchParams(await request.text());
            requests.push(Number(form.get('offset')));
            if (request.headers.get('api-key') !== TOKEN) {
                return [401, {message: 'Invalid API key'}];
            }
            const page = Number(form.get('offset')) / Number(form.get('limit'));
            return [200, {data: pages[page] ?? [], meta: {hasNextPage: page < pages.length - 1}}];
        });
    return requests;
}

async function setup() {
    const directory = await mkdtemp(join(tmpdir(), 'letterdrop-cli-'));
    return {
        directory,
        options: {
            apiToken: TOKEN,
            url: SITE,
            tmpPath: directory,
            outputPath: directory,
            cacheName: 'test',
            scrape: ['none'],
            report: true,
            renderer: 'silent'
        }
    };
}

function closed(context: any) {
    assert.throws(() => context.migrateContext.db, /not initialized/);
}

function zipEntries(path: any) {
    const files: any = {};
    fsUtils.zip.read(path, (name, entry) => {
        files[name] = /ghost-import(?:-\d+)?\.json$/.test(name) ? JSON.parse(entry.getData().toString()) : true;
    });
    return files;
}

const imported = async (context: any) =>
    JSON.parse(await readFile(join(context.importDirectory, 'ghost-import.json'), 'utf8')).data;

describe('Letterdrop context pipeline', () => {
    beforeEach(() => nock.disableNetConnect());
    afterEach(() => {
        nock.cleanAll();
        nock.enableNetConnect();
    });

    it('registers rereading, chunking, cache naming and report options', () => {
        assert.equal(command.defaults.rereadSource, false);
        assert.equal(command.defaults.postsPerFile, 2000);
        assert.equal(command.defaults.cacheName, null);
        assert.equal(command.defaults.report, false);
        assert.equal(command.defaults.tmpPath, null);
        assert.equal(command.defaults.outputPath, null);
        assert.equal(command.defaults.info, false);
        assert.equal('fallBackHTMLCard' in command.defaults, false);
    });

    it('writes no report or failed report unless asked', async () => {
        const fx = await setup();
        try {
            letterdrop([[post('1')]]);
            const context: any = {};
            await source.getTaskRunner({...fx.options, report: false}).run(context);
            assert.equal(context.reportFile, undefined);
            assert.equal(context.summary.imported, 1);
            nock.cleanAll();
            nock('https://app.letterdrop.com').post('/api/v1/posts').reply(500, {message: 'Server error'});
            const failed: any = {};
            await assert.rejects(source.getTaskRunner({...fx.options, report: false, rereadSource: true}).run(failed));
            assert.equal(failed.failedReport, undefined);
            assert.deepEqual(
                (await readdir(fx.directory)).filter(name => name.endsWith('.json')),
                []
            );
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('writes linked HTML chunks, a report and a ZIP, then remaps stored records without fetching', async () => {
        const fx = await setup();
        try {
            const first20 = Array.from({length: 20}, (_, index) => post(String(index + 1)));
            const requests = letterdrop([
                first20,
                [
                    // A repeated post keeps its newest version.
                    post('2', {title: 'Post 2 updated', updated: '2024-01-01T00:00:00.000Z'}),
                    post('21', {slug: 'post-1'}),
                    post('invalid', {publishedOn: 'never', updated: null})
                ]
            ]);
            const first: any = {};
            const runner = source.getTaskRunner({...fx.options, postsPerFile: 20, addPrimaryTag: 'Newsletter'});
            await runner.run(first);
            const fetching = runner.tasks.find(task => task.title === 'Fetching content');
            assert.equal(fetching!.isCompleted(), true);
            assert.equal(fetching!.output, null);
            closed(first);
            assert.deepEqual(requests, [0, 20]);
            assert.deepEqual(first.summary, {selected: 22, imported: 21, skipped: 1});
            assert.equal(first.exportedFiles, 2);
            assert.match(first.outputName, /^gh-letterdrop-test-\d+\.zip$/);

            const report = JSON.parse(await readFile(first.reportFile.path, 'utf8'));
            assert.equal(report.summary.status, 'complete');
            // The repeated post, the skipped post, and post 21 renamed from post-1 to post-1-2.
            assert.equal(report.summary.warnings, 3);
            assert.deepEqual(
                report.events
                    .map((event: any) => event.type)
                    .filter((type: any) => type !== 'post:inserted')
                    .sort(),
                ['record:skipped', 'slug:renamed', 'source:conflict']
            );
            assert.ok(report.events.some((event: any) => event.details.reason === 'Invalid Letterdrop post dates'));
            assert.equal(JSON.stringify(report).includes(TOKEN), false);

            const entries = zipEntries(first.outputFile.path);
            assert.deepEqual(
                Object.keys(entries).filter(name => !name.endsWith('/')),
                ['ghost-import-1.json', 'ghost-import-2.json']
            );
            const posts = [...entries['ghost-import-1.json'].data.posts, ...entries['ghost-import-2.json'].data.posts];
            assert.equal(posts.length, 21);
            assert.equal(posts[1].title, 'Post 2 updated');
            assert.equal(posts[20].slug, 'post-1-2');
            const [firstPost] = posts;
            assert.equal(firstPost.html, '<p>Read <a href="/post-2/">the next post</a></p>');
            assert.equal(firstPost.lexical, undefined);
            assert.equal(firstPost.published_at, '2023-01-02T03:04:05.000Z');
            assert.deepEqual(
                entries['ghost-import-1.json'].data.tags.map((tag: any) => tag.name),
                ['Newsletter', 'News', '#letterdrop']
            );
            assert.deepEqual(
                entries['ghost-import-1.json'].data.users.map((user: any) => user.email),
                ['jane-doe@example.com']
            );

            // A second run maps the stored records again; the API is no longer reachable.
            nock.cleanAll();
            const reused: any = {};
            const reusedRunner = source.getTaskRunner({...fx.options, zip: false, addPrimaryTag: 'Rerun'});
            await reusedRunner.run(reused);
            assert.equal(reusedRunner.tasks.find(task => task.title === 'Fetching content')!.output, null);
            assert.deepEqual(reused.summary, {selected: 22, imported: 21, skipped: 1});
            const result = await imported(reused);
            assert.deepEqual(
                result.posts.map((item: any) => [item.slug, item.id]),
                posts.map(item => [item.slug, item.id])
            );
            assert.deepEqual(
                result.tags.map((tag: any) => tag.name),
                ['Rerun', 'News', '#letterdrop']
            );
            assert.equal(
                (await readdir(reused.importDirectory)).some(name => /^ghost-import-\d+\.json$/.test(name)),
                false
            );

            // --rereadSource fetches again and replaces the stored source.
            const reread = letterdrop([[post('5')]]);
            const refreshed: any = {};
            await source.getTaskRunner({...fx.options, zip: false, rereadSource: true}).run(refreshed);
            assert.deepEqual(reread, [0]);
            assert.deepEqual(
                (await imported(refreshed)).posts.map((item: any) => item.slug),
                ['post-5']
            );
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('keeps each site in its own workspace', async () => {
        const fx = await setup();
        try {
            letterdrop([[post('1')]]);
            const context: any = {};
            await source
                .getTaskRunner({...fx.options, cacheName: null, zip: false, url: 'https://Example.com/blog/'})
                .run(context);
            assert.equal(context.fileCache.originalName, 'letterdrop-example.com-blog');
            const other: any = {};
            await source
                .getTaskRunner({...fx.options, cacheName: null, zip: false, url: 'https://example.org'})
                .run(other);
            assert.equal(other.fileCache.originalName, 'letterdrop-example.org');
            assert.notEqual(other.fileCache.cacheDir, context.fileCache.cacheDir);
            assert.match(other.outputName, /^gh-letterdrop-example-\d+\.zip$/);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('writes a failed report when every selected post is invalid or the API fails', async () => {
        const fx = await setup();
        try {
            letterdrop([[post('1', {publishedOn: 'never', updated: 'never'})]]);
            const invalid: any = {};
            await assert.rejects(source.getTaskRunner(fx.options).run(invalid), /Every selected Letterdrop post/);
            const report = JSON.parse(await readFile(invalid.failedReport, 'utf8'));
            assert.equal(report.summary.status, 'failed');
            assert.ok(report.events.some((event: any) => event.type === 'operation:failed'));
            assert.equal(invalid.outputFile, undefined);
            closed(invalid);

            const failed: any = {};
            const runner = source.getTaskRunner({...fx.options, apiToken: 'wrong-token', rereadSource: true});
            await assert.rejects(runner.run(failed), /page 1: 401 Invalid API key/);
            assert.equal(runner.tasks.find(task => task.title === 'Fetching content')!.hasFailed(), true);
            const failedReport = JSON.parse(await readFile(failed.failedReport, 'utf8'));
            assert.equal(JSON.stringify(failedReport).includes('wrong-token'), false);
            closed(failed);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('streams ZIP and report uploads and cleans the cache', async () => {
        const fx = await setup();
        const uploaded: any[] = [];
        try {
            letterdrop([[post('1')]]);
            const context: any = {};
            await source
                .getTaskRunner({
                    ...fx.options,
                    cache: false,
                    outputStorage: {
                        async upload({body, fileName, size}: {body: Readable; fileName: string; size: number}) {
                            assert.ok(body instanceof Readable);
                            let consumed = 0;
                            for await (const chunk of body) {
                                consumed += chunk.length;
                            }
                            assert.equal(consumed, size);
                            uploaded.push(fileName);
                            return `https://storage.example/${fileName}`;
                        }
                    }
                })
                .run(context);
            assert.deepEqual(uploaded, [context.outputName, context.outputName.replace(/\.zip$/, '.report.json')]);
            assert.match(context.outputFile.path, /^https:/);
            await assert.rejects(stat(context.fileCache.cacheDir), /ENOENT/);
            closed(context);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('downloads assets with Posts, Tags and Authors progress and zips them', async () => {
        const fx = await setup();
        try {
            letterdrop([[post('1', {body: '<p>Text</p><p><img src="https://cdn.letterdrop.example/photo.jpg"></p>'})]]);
            const imageBytes = await readFile(
                new URL('../../../mg-assetscraper-db/src/test/fixtures/image.jpg', import.meta.url)
            );
            const image = nock('https://cdn.letterdrop.example')
                .get('/photo.jpg')
                .reply(200, imageBytes, {'Content-Type': 'image/jpeg'});
            const context: any = {};
            const runner = source.getTaskRunner({...fx.options, scrape: ['assets']});
            await runner.run(context);
            assert.ok(image.isDone());
            const assets = runner.tasks.find(task => task.title === 'Fetch images via AssetScraper');
            assert.deepEqual(
                assets!.subtasks.map(subtask => [subtask.title, subtask.output]),
                [
                    ['Posts (1/1)', null],
                    ['Tags (2/2)', null],
                    ['Authors (1/1)', null]
                ]
            );
            const entries = zipEntries(context.outputFile.path);
            const [result] = entries['ghost-import.json'].data.posts;
            assert.ok(result.html.includes('__GHOST_URL__/content/images/'));
            assert.ok(Object.keys(entries).some(name => /^content\/images\/.+\.jpe?g$/.test(name)));
            closed(context);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('counts posts with --info', async () => {
        letterdrop([[post('1'), post('2')], [post('3')]]);
        const context: any = {};
        await source.getTaskRunner({apiToken: TOKEN, url: SITE, info: true, renderer: 'silent'}).run(context);
        assert.deepEqual(context.info, {totals: {posts: 3}});
    });

    it('rejects an invalid --postsPerFile or --url before fetching', async () => {
        const fx = await setup();
        try {
            await assert.rejects(
                source.getTaskRunner({...fx.options, postsPerFile: 0}).run({}),
                /--postsPerFile must be a positive integer/
            );
            await assert.rejects(source.getTaskRunner({...fx.options, url: 'example.com'}).run({}), /--url/);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});

const ADMIN_KEY = '0123456789abcdef01234567:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

/** Run the command with pretty-cli's log silenced, returning what it logged and the exit code it set. */
async function runCommand(argv: any) {
    const info = mock.method(ui.log, 'info', () => {});
    const error = mock.method(ui.log, 'error', () => {});
    try {
        await command.run(argv);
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

describe('Letterdrop context pipeline edge cases', () => {
    beforeEach(() => nock.disableNetConnect());
    afterEach(() => {
        nock.cleanAll();
        nock.enableNetConnect();
    });

    it('rejects a missing --url', async () => {
        await assert.rejects(source.getTaskRunner({apiToken: TOKEN, renderer: 'silent'}).run({}), /--url/);
    });

    it('writes the ZIP and report to the working directory without --outputPath', async () => {
        const fx = await setup();
        const cwd = process.cwd();
        try {
            process.chdir(fx.directory);
            letterdrop([[post('1')]]);
            const context: any = {};
            await source.getTaskRunner({...fx.options, outputPath: undefined}).run(context);
            assert.equal(dirname(context.outputFile.path), process.cwd());
            assert.equal(dirname(context.reportFile.path), process.cwd());
        } finally {
            process.chdir(cwd);
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('propagates destination author failures that are not fetch failures', async () => {
        const fx = await setup();
        letterdrop([[post('1')]]);
        nock('https://destination.example.com')
            .get('/ghost/api/admin/users/')
            .query(true)
            .reply(200, {users: [], meta: {pagination: {pages: 1}}});
        const write = mock.method(fsUtils.FileCache.prototype, 'writeTmpFile', async () => {
            throw new Error('disk full');
        });
        try {
            const context: any = {};
            await assert.rejects(
                source
                    .getTaskRunner({
                        ...fx.options,
                        zip: false,
                        ghostApiUrl: 'https://destination.example.com',
                        ghostAdminKey: ADMIN_KEY
                    })
                    .run(context),
                /disk full/
            );
            closed(context);
        } finally {
            write.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('matches destination authors, and warns when they cannot be fetched', async () => {
        const fx = await setup();
        try {
            letterdrop([[post('1')]]);
            nock('https://destination.example.com')
                .get('/ghost/api/admin/users/')
                .query(true)
                .reply(200, {
                    users: [
                        {id: '0123456789abcdef01234567', slug: 'jane', name: 'Jane', email: 'jane-doe@example.com'}
                    ],
                    meta: {pagination: {page: 1, pages: 1}}
                });
            const matched: any = {};
            await source
                .getTaskRunner({
                    ...fx.options,
                    zip: false,
                    ghostApiUrl: 'https://destination.example.com',
                    ghostAdminKey: ADMIN_KEY
                })
                .run(matched);
            assert.deepEqual(
                (await imported(matched)).users.map((user: any) => user.id),
                ['0123456789abcdef01234567']
            );

            nock('https://destination.example.com')
                .get('/ghost/api/admin/users/')
                .query(true)
                .reply(401, {errors: [{message: 'Unauthorized'}]});
            const warned: any = {};
            await source
                .getTaskRunner({
                    ...fx.options,
                    cacheName: 'warned',
                    zip: false,
                    ghostApiUrl: 'https://destination.example.com',
                    ghostAdminKey: ADMIN_KEY
                })
                .run(warned);
            const report = JSON.parse(await readFile(warned.reportFile.path, 'utf8'));
            assert.ok(report.events.some((event: any) => event.details.operation === 'Ghost author matching'));
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('reports failed asset downloads as warnings', async () => {
        const fx = await setup();
        try {
            letterdrop([[post('1', {body: '<p><img src="https://cdn.letterdrop.example/missing.jpg"></p>'})]]);
            const image = nock('https://cdn.letterdrop.example').get('/missing.jpg').reply(404);
            const context: any = {};
            await source.getTaskRunner({...fx.options, zip: false, scrape: ['assets']}).run(context);
            assert.ok(image.isDone());
            const report = JSON.parse(await readFile(context.reportFile.path, 'utf8'));
            assert.ok(report.events.some((event: any) => event.type === 'operation:warning'));
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('labels asset progress by title, name or Ghost ID when an entity has no slug', async () => {
        const fx = await setup();
        const entities = [
            {get: () => '', data: {title: 'A title'}},
            {get: () => '', data: {name: 'A name'}},
            {get: () => '', data: {}, ghostId: 'a-ghost-id'}
        ];
        const forEach = mock.method(MigrateContext.prototype, 'forEachAuthor', async (callback: any) => {
            for (const entity of entities) {
                await callback(entity);
            }
        });
        const processAssets = mock.method(AssetScraper.prototype, 'processAssets', async () => {});
        try {
            letterdrop([[post('1')]]);
            const context: any = {};
            await source.getTaskRunner({...fx.options, zip: false, scrape: ['assets']}).run(context);
            assert.deepEqual(
                processAssets.mock.calls.slice(-3).map(call => call.arguments[0]),
                entities
            );
        } finally {
            forEach.mock.restore();
            processAssets.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('keeps the local ZIP when outputStorage does not consume the upload', async () => {
        const fx = await setup();
        try {
            letterdrop([[post('1')]]);
            const context: any = {};
            await assert.rejects(
                source
                    .getTaskRunner({
                        ...fx.options,
                        outputStorage: {
                            async upload() {
                                return 'https://storage.example/ignored';
                            }
                        }
                    })
                    .run(context),
                /must consume the readable body/
            );
            assert.ok((await stat(context.recoveryFile)).size > 0);
            closed(context);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('keeps the original failure when the failed report cannot be written', async () => {
        const fx = await setup();
        const blocker = join(fx.directory, 'blocker');
        await writeFile(blocker, '');
        try {
            nock('https://app.letterdrop.com').post('/api/v1/posts').reply(500, {message: 'Server error'});
            const context: any = {};
            await assert.rejects(
                source.getTaskRunner({...fx.options, outputPath: join(blocker, 'out')}).run(context),
                /500/
            );
            assert.equal(context.failedReport, undefined);
            closed(context);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});

describe('Letterdrop command', () => {
    beforeEach(() => nock.disableNetConnect());
    afterEach(() => {
        nock.cleanAll();
        nock.enableNetConnect();
    });

    it('registers every option with sywac', () => {
        const flags: string[] = [];
        const sywac: any = {
            option(option: any) {
                flags.push(option.flags);
                return sywac;
            }
        };
        command.setup(sywac);
        assert.ok(flags.includes('--apiToken'));
        assert.ok(flags.includes('--report'));
    });

    it('runs a migration, trimming the URL and logging the summary and report', async () => {
        const fx = await setup();
        try {
            letterdrop([[post('1')]]);
            const argv: any = {...fx.options, url: `${SITE}/`, zip: false};
            const result = await runCommand(argv);
            assert.equal(argv.url, SITE);
            assert.equal(result.exitCode, undefined);
            assert.match(result.info[0], /^1 imported, 0 skipped, 0 warnings\. Report: .+\.report\.json$/);

            const quiet = await runCommand({...fx.options, zip: false, report: false});
            assert.deepEqual(quiet.info, ['1 imported, 0 skipped, 0 warnings.']);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('logs the post count with --info', async () => {
        letterdrop([[post('1'), post('2')]]);
        const result = await runCommand({apiToken: TOKEN, url: SITE, info: true, verbose: true, renderer: 'silent'});
        assert.deepEqual(result.info, ['Fetching info from Letterdrop site', 'Fetched 2 posts.']);
    });

    it('logs failures, sets the exit code and shows the cache when verbose', async () => {
        const fx = await setup();
        try {
            letterdrop([[post('1', {publishedOn: 'never', updated: 'never'})]]);
            const argv: any = {...fx.options, zip: false, veryVerbose: true};
            const failed = await runCommand(argv);
            assert.equal(argv.verbose, true);
            assert.equal(failed.exitCode, 1);
            assert.equal(failed.errors, 1);
            assert.equal(failed.info[0], 'Migrating from Letterdrop site');
            assert.match(failed.info.at(-1)!, /^Cached files can be found at /);

            // A run that fails before the cache exists has no cache to show.
            const early = await runCommand({...fx.options, verbose: true, postsPerFile: 0});
            assert.equal(early.exitCode, 1);
            assert.deepEqual(early.info, ['Migrating from Letterdrop site']);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});
