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
import WebScraper from '@tryghost/mg-webscraper';
import {ui} from '@tryghost/pretty-cli';
import source from '../sources/wp-api.js';
import command from '../commands/wp-api.js';

const SITE = 'https://example.com';

const post = (id: number, extra: Record<string, unknown> = {}) => ({
    id,
    type: 'post',
    slug: `post-${id}`,
    status: 'publish',
    link: `${SITE}/post-${id}/`,
    title: {rendered: `Title ${id}`},
    content: {rendered: `<p><a href="${SITE}/post-2/">Next</a></p>`},
    excerpt: {rendered: ''},
    date_gmt: '2024-01-01T00:00:00',
    modified_gmt: '2024-01-01T00:00:00',
    author: 1,
    _embedded: {
        'wp:term': [[{id: 3, taxonomy: 'category', slug: 'news', name: 'News', link: `${SITE}/category/news/`}]]
    },
    ...extra
});

const user = {id: 1, slug: 'admin', name: 'Admin', link: `${SITE}/author/admin/`};

/** Serve WordPress REST collections with paging headers; returns the requested URLs. */
function wordpress(data: Record<string, unknown[]>) {
    const requests: any[] = [];
    nock(SITE)
        .persist()
        .get(/^\/wp-json\/wp\/v2\//)
        .reply((request: any) => {
            const url = new URL(request.url);
            requests.push(url);
            const items = data[url.pathname.split('/')[4]] ?? [];
            const perPage = Number(url.searchParams.get('per_page') ?? 10);
            const page = Number(url.searchParams.get('page') ?? 1);
            return [
                200,
                items.slice((page - 1) * perPage, page * perPage),
                {'X-WP-Total': String(items.length), 'X-WP-TotalPages': String(Math.ceil(items.length / perPage))}
            ];
        });
    return requests;
}

async function setup() {
    const directory = await mkdtemp(join(tmpdir(), 'wp-api-cli-'));
    return {
        directory,
        options: {
            url: SITE,
            tmpPath: directory,
            outputPath: directory,
            cacheName: 'test',
            scrape: ['none'],
            limit: 100,
            report: true,
            renderer: 'silent'
        }
    };
}

function closed(context: any) {
    assert.throws(() => context.migrateContext.db, /not initialized/);
}

function zipImports(path: string) {
    const files: any = {};
    fsUtils.zip.read(path, (name, entry) => {
        if (/ghost-import(?:-\d+)?\.json$/.test(name)) {
            files[name.split('/').pop()!] = JSON.parse(entry.getData().toString());
        }
    });
    return files;
}

describe('WordPress API context pipeline', () => {
    beforeEach(() => nock.disableNetConnect());
    afterEach(() => {
        nock.cleanAll();
        nock.enableNetConnect();
    });

    it('registers rereading, chunking and cache naming options', () => {
        assert.equal(command.defaults.rereadSource, false);
        assert.equal(command.defaults.postsPerFile, 2000);
        assert.equal(command.defaults.cacheName, null);
        assert.equal(command.defaults.report, false);
        assert.equal(command.defaults.removeDuplicateFeatureImage, true);
        assert.equal('fallBackHTMLCard' in command.defaults, false);
    });

    it('keeps both copies of featured media in the exported body when removal is disabled', async t => {
        const fx = await setup();
        t.after(() => rm(fx.directory, {recursive: true, force: true}));
        const image = `${SITE}/photo.jpg`;
        const standalone = `<p><img src="${image}"></p>`;
        const inline = `<p><img src="${image}">Opening sentence.</p>`;
        wordpress({
            posts: [
                post(1, {
                    content: {rendered: standalone + inline},
                    featured_media: 10,
                    _embedded: {'wp:featuredmedia': [{source_url: image}]}
                })
            ],
            users: [user]
        });

        for (const [removeDuplicateFeatureImage, expected] of [
            [true, inline],
            [false, standalone + inline]
        ]) {
            const context: any = {};
            await source
                .getTaskRunner({...fx.options, featureImage: 'featuredmedia', removeDuplicateFeatureImage, zip: false})
                .run(context);
            const {data} = JSON.parse(await readFile(join(context.importDirectory, 'ghost-import.json'), 'utf8'));
            assert.equal(data.posts[0].html, expected);
            assert.equal(data.posts[0].feature_image, image);
        }
    });

    it('writes no report or failed report unless asked', async () => {
        const fx = await setup();
        try {
            wordpress({posts: [post(1)], users: [user]});
            const context: any = {};
            await source.getTaskRunner({...fx.options, report: false}).run(context);
            assert.equal(context.reportFile, undefined);
            assert.equal(context.summary.imported, 1);
            nock.cleanAll();
            nock(SITE).get(/.*/).reply(500, {code: 'error', message: 'Server down'});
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
            const requests = wordpress({posts: [post(1), post(2), post(3, {date_gmt: null})], users: [user]});
            const first: any = {apiUser: null, usersJSON: null};
            const runner = source.getTaskRunner({...fx.options, limit: 2, postsPerFile: 1});
            await runner.run(first);
            const fetching: any = runner.tasks.find(task => task.title === 'Fetching content');
            assert.equal(fetching.isCompleted(), true);
            assert.equal(fetching.output, null);
            closed(first);
            assert.deepEqual(first.summary, {selected: 3, imported: 2, skipped: 1});
            assert.equal(first.exportedFiles, 2);
            assert.equal(requests.filter(url => url.searchParams.get('page')).length, 3);

            const report = JSON.parse(await readFile(first.reportFile.path, 'utf8'));
            assert.equal(report.summary.status, 'complete');
            assert.equal(report.summary.warnings, 1);
            assert.ok(report.events.some((event: any) => event.type === 'record:skipped'));

            const imports = zipImports(first.outputFile.path);
            assert.deepEqual(Object.keys(imports).sort(), ['ghost-import-1.json', 'ghost-import-2.json']);
            const [firstPost] = imports['ghost-import-1.json'].data.posts;
            assert.ok(firstPost.html.includes('href="/post-2/"'));
            assert.equal(firstPost.lexical, undefined);
            assert.equal(imports['ghost-import-1.json'].data.tags[0].name, 'News');
            assert.equal(imports['ghost-import-1.json'].data.users[0].slug, 'admin');

            // A second run maps the stored records again; the API is no longer reachable.
            nock.cleanAll();
            const reused: any = {};
            const reusedRunner = source.getTaskRunner({...fx.options, zip: false, addTag: 'Rerun'});
            await reusedRunner.run(reused);
            assert.equal(reusedRunner.tasks.find(task => task.title === 'Fetching content')!.output, null);
            assert.equal(reused.summary.imported, 2);
            const result = JSON.parse(await readFile(join(reused.importDirectory, 'ghost-import.json'), 'utf8'));
            assert.equal(result.data.posts[0].id, firstPost.id);
            assert.ok(result.data.tags.some((tag: any) => tag.name === 'Rerun'));
            assert.equal(
                (await readdir(reused.importDirectory)).some(name => /^ghost-import-\d+\.json$/.test(name)),
                false
            );

            // --rereadSource fetches again and replaces the stored source.
            wordpress({posts: [post(4)], users: [user]});
            const refreshed: any = {};
            await source.getTaskRunner({...fx.options, zip: false, rereadSource: true}).run(refreshed);
            assert.equal(refreshed.summary.imported, 1);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('keeps a separate source for each batch', async () => {
        const fx = await setup();
        try {
            wordpress({posts: [post(1), post(2)], users: [user]});
            const imported = async (context: any) =>
                JSON.parse(await readFile(join(context.importDirectory, 'ghost-import.json'), 'utf8')).data.posts.map(
                    (item: any) => item.slug
                );
            const batchOne: any = {};
            await source.getTaskRunner({...fx.options, zip: false, limit: 1, batch: 1}).run(batchOne);
            assert.deepEqual(await imported(batchOne), ['post-1']);
            const batchTwo: any = {};
            await source.getTaskRunner({...fx.options, zip: false, limit: 1, batch: 2}).run(batchTwo);
            assert.deepEqual(await imported(batchTwo), ['post-2']);
            assert.ok((await readdir(batchOne.fileCache.tmpDir)).includes('mg-context-batch-1.sqlite'));
            assert.ok((await readdir(batchOne.fileCache.tmpDir)).includes('mg-context-batch-2.sqlite'));
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('writes a failed report when every selected item is invalid or the API fails', async () => {
        const fx = await setup();
        try {
            wordpress({posts: [post(1, {date_gmt: null})], users: [user]});
            const invalid: any = {};
            await assert.rejects(source.getTaskRunner(fx.options).run(invalid), /Every selected/);
            const report = JSON.parse(await readFile(invalid.failedReport, 'utf8'));
            assert.equal(report.summary.status, 'failed');
            assert.ok(report.events.some((event: any) => event.type === 'operation:failed'));
            assert.equal(invalid.outputFile, undefined);
            closed(invalid);

            nock.cleanAll();
            nock(SITE).get(/.*/).reply(500, {code: 'error', message: 'Server down'});
            const failed: any = {};
            const runner = source.getTaskRunner({...fx.options, rereadSource: true});
            await assert.rejects(runner.run(failed));
            assert.equal(runner.tasks.find(task => task.title === 'Fetching content')!.hasFailed(), true);
            assert.ok((await stat(failed.failedReport)).size > 0);
            closed(failed);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('streams ZIP and report uploads and cleans the cache', async () => {
        const fx = await setup();
        const uploaded: any[] = [];
        try {
            wordpress({posts: [post(1)], users: [user]});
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
            assert.equal(uploaded.length, 2);
            assert.ok(uploaded[0].endsWith('.zip'));
            assert.ok(uploaded[1].endsWith('.report.json'));
            assert.match(context.outputFile.path, /^https:/);
            await assert.rejects(stat(context.fileCache.cacheDir), /ENOENT/);
            closed(context);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('scrapes published post metadata from the original post URL', async () => {
        const fx = await setup();
        try {
            wordpress({posts: [post(1)], users: [user]});
            const page = nock(SITE)
                .get('/post-1/')
                .reply(
                    200,
                    '<html><head><title>Scraped title</title><meta name="description" content="Scraped description"></head><body></body></html>'
                );
            const context: any = {};
            const runner = source.getTaskRunner({...fx.options, zip: false, scrape: ['web']});
            await runner.run(context);
            assert.ok(page.isDone());
            const scraping: any = runner.tasks.find(task => task.title === 'Fetch missing data via WebScraper');
            assert.deepEqual(
                scraping.subtasks.map((subtask: any) => [subtask.title, subtask.output]),
                [['Posts (1/1)', null]]
            );
            const result = JSON.parse(await readFile(join(context.importDirectory, 'ghost-import.json'), 'utf8'));
            const meta = result.data.posts_meta.find((row: any) => row.post_id === result.data.posts[0].id);
            assert.equal(meta.meta_title, 'Scraped title');
            assert.equal(meta.meta_description, 'Scraped description');
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('downloads assets with Posts, Tags and Authors progress', async () => {
        const fx = await setup();
        try {
            wordpress({
                posts: [post(1, {content: {rendered: `<p><img src="${SITE}/image.jpg"></p>`}})],
                users: [user]
            });
            const imageBytes = await readFile(
                new URL('../../../mg-assetscraper-db/src/test/fixtures/image.jpg', import.meta.url)
            );
            const image = nock(SITE).get('/image.jpg').reply(200, imageBytes, {'Content-Type': 'image/jpeg'});
            const context: any = {};
            const runner = source.getTaskRunner({...fx.options, zip: false, scrape: ['assets']});
            await runner.run(context);
            assert.ok(image.isDone());
            const assets: any = runner.tasks.find(task => task.title === 'Fetch images via AssetScraper');
            assert.deepEqual(
                assets.subtasks.map((subtask: any) => [subtask.title, subtask.output]),
                [
                    ['Posts (1/1)', null],
                    // News plus the #wp tag the mapper adds
                    ['Tags (2/2)', null],
                    ['Authors (1/1)', null]
                ]
            );
            const result = JSON.parse(await readFile(join(context.importDirectory, 'ghost-import.json'), 'utf8'));
            assert.ok(result.data.posts[0].html.includes('/content/images/'));
            closed(context);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('reports content totals with --info', async () => {
        wordpress({posts: [post(1), post(2)], pages: [post(3, {type: 'page'})], users: [user]});
        const context: any = {errors: []};
        await source
            .getTaskRunner({url: SITE, info: true, posts: true, pages: true, limit: 1, renderer: 'silent'})
            .run(context);
        assert.deepEqual(context.info.totals, {posts: 2, pages: 1, users: 1});
        assert.deepEqual(context.info.batches, {posts: 2, pages: 1, users: 1});
    });
});

const DESTINATION = 'https://destination.example.com';
const ADMIN_KEY = '0123456789abcdef01234567:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

/** Serve one page of destination Ghost users. */
const ghostUsers = (status: number, body: object) =>
    nock(DESTINATION).get('/ghost/api/admin/users/').query(true).reply(status, body);

/** Run the command with its console output silenced, returning what it logged and the exit code it set. */
async function runCommand(argv: any) {
    const logs = {info: [] as string[], warn: [] as string[], error: [] as unknown[][]};
    const info = mock.method(ui.log, 'info', (...args: unknown[]) => logs.info.push(args.join(' ')));
    const warn = mock.method(ui.log, 'warn', (...args: unknown[]) => logs.warn.push(args.join(' ')));
    const error = mock.method(ui.log, 'error', (...args: unknown[]) => logs.error.push(args));
    try {
        await command.run(argv);
        return {...logs, exitCode: process.exitCode};
    } finally {
        for (const method of [info, warn, error]) {
            method.mock.restore();
        }
        process.exitCode = undefined;
    }
}

describe('WordPress API context pipeline edge cases', () => {
    beforeEach(() => nock.disableNetConnect());
    afterEach(() => {
        nock.cleanAll();
        nock.enableNetConnect();
    });

    it('converts and post-processes scraped metadata', async () => {
        const fx = await setup();
        try {
            wordpress({posts: [post(1)], users: [user]});
            const context: any = {};
            await source.getTaskRunner({...fx.options, zip: false}).run(context);
            const {config, postProcessor} = context.webScraper;
            const long = 'x'.repeat(600);
            for (const field of ['meta_description', 'og_description', 'twitter_description']) {
                assert.equal(config.posts[field].convert(''), undefined);
                assert.equal(config.posts[field].convert(long).length, 499);
            }
            assert.equal(config.posts.html.convert(''), undefined);
            assert.equal(config.posts.html.convert('<img src="a.jpg">'), false);
            assert.equal(config.posts.html.convert('<iframe></iframe>'), '<iframe></iframe>');
            assert.equal(config.posts.codeinjection_head.convert(''), undefined);
            assert.equal(config.posts.codeinjection_head.convert('a{}'), '<style>a{}</style>');
            assert.equal(config.posts.og_image.convert(`${SITE}/a.jpg`), `${SITE}/a.jpg`);
            assert.equal(config.posts.twitter_image.convert(`${SITE}/a.jpg`), `${SITE}/a.jpg`);

            assert.deepEqual(postProcessor({html: ''}, {html: '<p>Body</p>'}, {}), {});
            assert.deepEqual(
                postProcessor(
                    {
                        html: '<iframe></iframe>',
                        og_image: `${SITE}/a-300x200.jpg`,
                        twitter_image: `${SITE}/b-1024x768.png`
                    },
                    {html: '<p>Body</p>'},
                    {featureImage: 'og:image'}
                ),
                {
                    html: '<!--kg-card-begin: html--><iframe></iframe><!--kg-card-end: html--><p>Body</p>',
                    og_image: `${SITE}/a.jpg`,
                    twitter_image: `${SITE}/b.png`,
                    feature_image: `${SITE}/a.jpg`
                }
            );
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('rejects an invalid --postsPerFile before fetching', async () => {
        const fx = await setup();
        try {
            const context: any = {};
            await assert.rejects(
                source.getTaskRunner({...fx.options, postsPerFile: 0}).run(context),
                /--postsPerFile must be a positive integer/
            );
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('keys the cache by the site URL and writes to the working directory without --outputPath', async () => {
        const fx = await setup();
        const cwd = process.cwd();
        try {
            wordpress({posts: [post(1)], users: [user]});
            process.chdir(fx.directory);
            const context: any = {};
            await source.getTaskRunner({...fx.options, cacheName: undefined, outputPath: undefined}).run(context);
            assert.equal(dirname(context.outputFile.path), process.cwd());
            assert.equal(dirname(context.reportFile.path), process.cwd());
            assert.notEqual(context.fileCache.cacheName, 'wp-api-test');
        } finally {
            process.chdir(cwd);
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('records the error when --info cannot reach the API', async () => {
        nock(SITE).get(/.*/).reply(500, {code: 'error', message: 'Server down'});
        const context: any = {errors: []};
        await assert.rejects(
            source.getTaskRunner({url: SITE, info: true, posts: true, pages: true, renderer: 'silent'}).run(context)
        );
        assert.equal(context.errors[0].message, 'Failed to fetch content from WP API');
    });

    it('matches destination Ghost users, and reports fetch failures as warnings', async () => {
        const fx = await setup();
        const options = {...fx.options, zip: false, ghostApiUrl: DESTINATION, ghostAdminKey: ADMIN_KEY};
        try {
            wordpress({posts: [post(1)], users: [user]});
            const users = ghostUsers(200, {
                users: [{id: 'u1', name: 'Destination Admin', slug: 'admin', email: 'admin@example.com'}],
                meta: {pagination: {pages: 1}}
            });
            const matched: any = {};
            await source.getTaskRunner(options).run(matched);
            assert.ok(users.isDone());
            assert.equal(matched.summary.imported, 1);

            ghostUsers(401, {errors: [{message: 'Unauthorized'}]});
            const unmatched: any = {};
            await source.getTaskRunner({...options, cacheName: 'unmatched'}).run(unmatched);
            assert.equal(unmatched.summary.imported, 1);
            const report = JSON.parse(await readFile(unmatched.reportFile.path, 'utf8'));
            assert.ok(report.events.some((event: any) => event.details.operation === 'Ghost author matching'));
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('propagates destination author failures that are not fetch failures', async () => {
        const fx = await setup();
        const original = fsUtils.FileCache.prototype.writeTmpFile;
        const write = mock.method(
            fsUtils.FileCache.prototype,
            'writeTmpFile',
            async function (this: any, data: any, filename: string, ...rest: any[]) {
                if (filename.startsWith('ghost-users-')) {
                    throw new Error('disk full');
                }
                return original.call(this, data, filename, ...rest);
            }
        );
        try {
            wordpress({posts: [post(1)], users: [user]});
            ghostUsers(200, {users: [], meta: {pagination: {pages: 1}}});
            const context: any = {};
            await assert.rejects(
                source
                    .getTaskRunner({...fx.options, zip: false, ghostApiUrl: DESTINATION, ghostAdminKey: ADMIN_KEY})
                    .run(context),
                /disk full/
            );
            closed(context);
        } finally {
            write.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('skips drafts when scraping and reports remote scrape failures but propagates other failures', async () => {
        const fx = await setup();
        try {
            wordpress({posts: [post(1), post(2, {status: 'draft'})], users: [user]});
            const optional = mock.method(WebScraper.prototype, 'scrapeUrl', async () => {
                throw Object.assign(new Error('optional fetch failure'), {errorType: 'ScrapeError'});
            });
            try {
                const context: any = {};
                await source.getTaskRunner({...fx.options, zip: false, scrape: ['web'], drafts: true}).run(context);
                assert.equal(context.summary.imported, 2);
                assert.equal(optional.mock.callCount(), 1);
                const report = JSON.parse(await readFile(context.reportFile.path, 'utf8'));
                assert.ok(report.events.some((event: any) => event.details.operation === 'Web scraping'));
            } finally {
                optional.mock.restore();
            }
            const broken = mock.method(WebScraper.prototype, 'scrapeUrl', async () => {
                throw new Error('cache write failed');
            });
            try {
                const context: any = {};
                await assert.rejects(
                    source.getTaskRunner({...fx.options, zip: false, scrape: ['web']}).run(context),
                    /cache write failed/
                );
                closed(context);
            } finally {
                broken.mock.restore();
            }
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('reports failed asset downloads as warnings', async () => {
        const fx = await setup();
        try {
            wordpress({
                posts: [post(1, {content: {rendered: `<p><img src="${SITE}/missing.jpg"></p>`}})],
                users: [user]
            });
            const image = nock(SITE).get('/missing.jpg').reply(404);
            const context: any = {};
            await source.getTaskRunner({...fx.options, zip: false, scrape: ['assets']}).run(context);
            assert.ok(image.isDone());
            assert.equal(context.warningCount, 1);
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
            wordpress({posts: [post(1)], users: [user]});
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

    it('rejects storage adapters that resolve without consuming their readable body', async () => {
        const fx = await setup();
        try {
            wordpress({posts: [post(1)], users: [user]});
            const context: any = {};
            await assert.rejects(
                source
                    .getTaskRunner({...fx.options, outputStorage: {upload: async () => 'ignored-stream'}})
                    .run(context),
                /consume the readable body/
            );
            assert.ok((await stat(context.recoveryFile)).size > 0);
            closed(context);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('keeps the original failure when the failed report cannot be written', async () => {
        const fx = await setup();
        const write = mock.method(MigrateContext.prototype, 'writeMigrationReport', async () => {
            throw new Error('report write failed');
        });
        try {
            wordpress({posts: [post(1, {date_gmt: null})], users: [user]});
            const context: any = {};
            await assert.rejects(source.getTaskRunner(fx.options).run(context), /Every selected/);
            assert.equal(context.failedReport, undefined);
            closed(context);
        } finally {
            write.mock.restore();
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});

describe('WordPress API command', () => {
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
        assert.ok(flags.includes('--url'));
        assert.ok(flags.includes('--report'));
    });

    it('runs a migration, trimming the URL and logging the summary and report', async () => {
        const fx = await setup();
        try {
            wordpress({posts: [post(1)], users: [user]});
            const argv: any = {...fx.options, url: `${SITE}/`, zip: false, batch: 0, veryVerbose: true};
            const result = await runCommand(argv);
            assert.equal(argv.url, SITE);
            assert.equal(argv.verbose, true);
            assert.equal(result.exitCode, undefined);
            assert.deepEqual(result.info[0], `Migrating from site at ${SITE}`);
            assert.match(result.info[1], /^1 imported, 0 skipped, 0 warnings\. Report: .+\.report\.json$/);

            const quiet = await runCommand({...fx.options, zip: false, batch: 0, report: false});
            assert.deepEqual(quiet.info, ['1 imported, 0 skipped, 0 warnings.']);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('reports batch and content totals with --info', async () => {
        wordpress({posts: [post(1), post(2)], pages: [post(3, {type: 'page'})], users: [user]});
        const result = await runCommand({
            url: SITE,
            info: true,
            verbose: true,
            posts: true,
            pages: true,
            batch: 1,
            limit: 1,
            renderer: 'silent'
        });
        assert.deepEqual(result.info, [
            `Fetching info from site at ${SITE}`,
            'Running batch 1 (groups of 1 posts)',
            'Batch info: 2 posts, 1 pages, 3 batches.'
        ]);
    });

    it('reads credentials and users files', async () => {
        const fx = await setup();
        try {
            const usersJSON = join(fx.directory, 'users.json');
            await writeFile(usersJSON, JSON.stringify([user]));
            const usersXML = join(fx.directory, 'users.xml');
            await writeFile(
                usersXML,
                `<root><row><source_user_id>1</source_user_id><user_nicename>admin</user_nicename><display_name>Admin</display_name><description>Bio</description><user_email>admin@example.com</user_email><user_url>${SITE}</user_url></row><row><source_user_id></source_user_id><user_nicename></user_nicename><display_name></display_name><description></description><user_email></user_email><user_url></user_url></row></root>`
            );
            const emptyXML = join(fx.directory, 'empty.xml');
            await writeFile(emptyXML, '<root></root>');
            const usersCSV = join(fx.directory, 'users.csv');

            const runs: any[] = [];
            const getTaskRunner = mock.method(source, 'getTaskRunner', () => ({
                run: async (context: any) => {
                    runs.push(context);
                    context.summary = {imported: 0, skipped: 0};
                    context.warningCount = 0;
                }
            }));
            try {
                const valid = await runCommand({...fx.options, batch: 0, auth: 'user:pass', users: usersJSON});
                assert.equal(valid.info[0], 'Using authentication for WordPress API');
                assert.deepEqual(runs[0].apiUser, {username: 'user', password: 'pass'});
                assert.deepEqual(runs[0].usersJSON, [user]);

                const invalid = await runCommand({...fx.options, batch: 0, auth: 'user', users: usersXML});
                assert.match(invalid.info[0], /^Not running in authenticated mode/);
                assert.deepEqual(runs[1].apiUser, {});
                assert.deepEqual(runs[1].usersJSON, [
                    {
                        id: 1,
                        slug: 'admin',
                        name: 'Admin',
                        description: 'Bio',
                        email: 'admin@example.com',
                        url: SITE
                    },
                    {id: null, slug: null, name: null, description: null, email: null, url: null}
                ]);

                await runCommand({...fx.options, batch: 0, auth: 'a:b:c', users: emptyXML});
                assert.deepEqual(runs[2].apiUser, {});
                assert.deepEqual(runs[2].usersJSON, []);

                const unsupported = await runCommand({...fx.options, batch: 0, users: usersCSV});
                assert.deepEqual(unsupported.warn, [
                    `${usersCSV} is an unsupported file format. Should be JSON or XML`
                ]);
                assert.equal(runs[3].usersJSON, undefined);
            } finally {
                getTaskRunner.mock.restore();
            }
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });

    it('stops when the co-authors file is missing', async () => {
        const result = await runCommand({url: SITE, coAuthors: '/missing/co-authors.xml'});
        assert.deepEqual(result.error, [['Co-authors file not found: /missing/co-authors.xml']]);
        assert.equal(result.exitCode, 1);
    });

    it('logs failures and sets the exit code', async () => {
        const fx = await setup();
        try {
            const result = await runCommand({...fx.options, batch: 0, postsPerFile: 0});
            assert.equal(result.exitCode, 1);
            assert.match(String(result.error[0][0]), /--postsPerFile must be a positive integer/);
        } finally {
            await rm(fx.directory, {recursive: true, force: true});
        }
    });
});
