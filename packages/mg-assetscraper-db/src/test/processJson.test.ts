import assert from 'node:assert/strict';
import {after, afterEach, beforeEach, describe, it} from 'node:test';
import {mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Listr} from 'listr2';
import fsUtils from '@tryghost/mg-fs-utils';
import AssetScraper from '../index.js';
import {createDisplayRunner} from './helpers.js';

const fixtures = fileURLToPath(new URL('../../src/test/fixtures/', import.meta.url));
const exportPath = join(fixtures, 'ghost-files.json');
const image = readFileSync(join(fixtures, 'image.jpg'));
const tmpPath = join(tmpdir(), `assetscraper-json-tests-${Date.now()}`);

const baseUrl = 'https://site.example.com';
const cdn = 'https://cdn.example.com';

/** Every file in the export, in the order it should be downloaded. */
const siteFiles = [
    '2024/01/one.jpg',
    'size/w600/2024/01/one.jpg',
    '2024/01/feature.jpg',
    '2024/01/og.jpg',
    '2024/01/mobiledoc.jpg',
    'tag.jpg',
    'alice.jpg',
    'newsletter.jpg',
    'snippet.jpg',
    'logo.jpg',
    'background.jpg',
    'about.jpg',
    'theme.jpg'
].map(path => `${baseUrl}/content/images/${path}`);
const allFiles = [`${cdn}/remote.jpg`, ...siteFiles];

const readData = (path: string) => JSON.parse(readFileSync(path, 'utf-8')).db[0].data;
const local = (path: string) => `__GHOST_URL__/content/images/site-example-com/${path}`;

describe('processJson', () => {
    let fileCache: any;
    let scraper: AssetScraper;
    let requested: string[];
    let missing: string[];

    beforeEach(() => {
        fileCache = new fsUtils.FileCache('processJson', {tmpPath});
        requested = [];
        missing = [];
        mkdirSync(tmpPath, {recursive: true});
    });

    afterEach(async () => {
        scraper?.close();
        await fileCache.emptyCurrentCacheDir();
    });

    after(() => {
        rmSync(tmpPath, {recursive: true, force: true});
    });

    /** Fake downloads, recording each requested URL. */
    const init = async (newScraper: AssetScraper) => {
        scraper = newScraper;
        scraper.getRemoteMedia = async url => {
            requested.push(url);
            if (missing.includes(url)) {
                throw new Error('Not found');
            }
            return {body: image, headers: {'content-type': 'image/jpeg'}, statusCode: 200};
        };
        await scraper.init();
        return scraper;
    };

    const run = async () => {
        const runner = createDisplayRunner(task => scraper.processJson(task));
        await runner.run();
        return runner.getDisplay();
    };

    const runAndRead = async () => {
        const display = await run();
        const outputPath = join(tmpPath, 'output.json');
        await scraper.writeUpdatedJson(outputPath);
        return {display, data: readData(outputPath)};
    };

    it('downloads and replaces every asset, with numbered tasks', async () => {
        await init(new AssetScraper(fileCache, exportPath, {domains: [cdn], baseUrl, concurrency: 1}));

        const {display, data} = await runAndRead();

        assert.deepEqual(display, [
            '→ 2 posts, 1 tag, 1 author, 1 newsletter, 1 snippet, site settings, theme settings',
            '✓ 1/8: Post: Lorem Ipsum - lorem-ipsum',
            '✓ 2/8: Post: Dolor - dolor',
            '✓ 3/8: Tag: News - news',
            '✓ 4/8: Author: Alice - alice',
            '✓ 5/8: Newsletter: Weekly - weekly',
            '✓ 6/8: Snippet: Signature',
            '✓ 7/8: Site settings',
            '✓ 8/8: Theme settings'
        ]);
        assert.deepEqual(requested, allFiles);
        assert.deepEqual(scraper.failedDownloads, []);

        const [lorem, dolor] = data.posts;
        assert.equal(
            lorem.html,
            `<a href="__GHOST_URL__/dolor/">Dolor</a><img src="${local('2024/01/one.jpg')}" srcset="${local('size/w600/2024/01/one.jpg')} 600w, ${local('2024/01/one.jpg')} 1000w"><img src="__GHOST_URL__/content/images/cdn-example-com/remote.jpg">`
        );
        assert.equal(JSON.parse(lorem.lexical).root.children[0].src, local('2024/01/one.jpg'));
        assert.equal(lorem.feature_image, local('2024/01/feature.jpg'));
        assert.equal(data.posts_meta[0].og_image, local('2024/01/og.jpg'));
        assert.equal(JSON.parse(dolor.mobiledoc).cards[0][1].src, local('2024/01/mobiledoc.jpg'));
        assert.equal(data.tags[0].feature_image, local('tag.jpg'));
        assert.equal(data.users[0].profile_image, local('alice.jpg'));
        assert.equal(data.newsletters[0].header_image, local('newsletter.jpg'));
        assert.equal(JSON.parse(data.snippets[0].lexical).root.children[0].src, local('snippet.jpg'));

        const settings = Object.fromEntries(data.settings.map(({key, value}: any) => [key, value]));
        assert.equal(settings.logo, local('logo.jpg'));
        assert.equal(settings.portal_button_icon, 'icon-1');
        assert.equal(settings.codeinjection_head, `<style>body {background: url(${local('background.jpg')});}</style>`);
        assert.deepEqual(JSON.parse(settings.navigation), [
            {url: '/', label: 'Home'},
            {url: '__GHOST_URL__/about/', label: 'About', icon: local('about.jpg')}
        ]);
        assert.deepEqual(
            data.custom_theme_settings.map(({value}: any) => value),
            [local('theme.jpg'), 'Wide']
        );
    });

    it('also accepts the path after the options', async () => {
        await init(new AssetScraper(fileCache, {domains: [cdn], baseUrl, concurrency: 1}, exportPath));
        await run();
        assert.deepEqual(requested, allFiles);
    });

    it('only needs `baseUrl`, with or without trailing slashes', async () => {
        await init(new AssetScraper(fileCache, exportPath, {baseUrl: `${baseUrl}//`, concurrency: 1}));
        await run();
        assert.deepEqual(requested, siteFiles);
    });

    it('leaves `__GHOST_URL__` alone when there is no URL to fetch it from', async () => {
        await init(new AssetScraper(fileCache, exportPath, {domains: [cdn]}));

        const {data} = await runAndRead();

        assert.deepEqual(requested, [`${cdn}/remote.jpg`]);
        assert.deepEqual(scraper.failedDownloads, []);
        const expected = readFileSync(exportPath, 'utf-8').replace(
            `${cdn}/remote.jpg`,
            '__GHOST_URL__/content/images/cdn-example-com/remote.jpg'
        );
        assert.deepEqual(data, JSON.parse(expected).db[0].data);
    });

    it('keeps `__GHOST_URL__` for failed downloads', async () => {
        missing = siteFiles;
        await init(new AssetScraper(fileCache, exportPath, {baseUrl}));

        const {display, data} = await runAndRead();

        assert.deepEqual(data, readData(exportPath));
        assert.equal(display[1], '✓ 1/8: Post: Lorem Ipsum - lorem-ipsum (4 failed)');
        assert.deepEqual(scraper.failedDownloads.map(({url}) => url).sort(), [...siteFiles].sort());
    });

    it('finds files of every type, and stops at the end of each URL', async () => {
        await init(new AssetScraper(fileCache, exportPath, {baseUrl, findOnlyMode: true}));
        const file = '__GHOST_URL__/content/files/2024/a.pdf';
        const media = '__GHOST_URL__/content/media/2024/b.mp4?v=1';

        for (const content of [
            `"${file}" '${media}'`,
            `[a](${file}) ${media}`,
            `<p>${file}</p>${media}`,
            `{\\"src\\":\\"${file}\\"}&quot;${media}&quot;`,
            `${file},${media},`,
            `${file}\n${media}`
        ]) {
            await scraper.inlineContent(content);
            assert.deepEqual(scraper.foundItems.splice(0), [file, media], content);
        }

        await scraper.inlineContent(
            '"__GHOST_URL__/about/" "__GHOST_URL__/content/themes/a.css" "__GHOST_URL__/content/images/"'
        );
        assert.deepEqual(scraper.foundItems, []);
    });

    it('does not mix up new paths with existing ones', async () => {
        await init(new AssetScraper(fileCache, exportPath, {domains: [cdn], baseUrl, processBase64Images: true}));
        const embedded = `data:image/jpeg;base64,${image.toString('base64')}`;
        // The second file is stored at the first one's current path, such as after an earlier migration
        const old = local('a.jpg');

        const html = await scraper.inlineContent(
            ['__GHOST_URL__/content/images/a.jpg', old, `${cdn}/b.jpg`, embedded].map(src => `"${src}"`).join(' ')
        );

        const [first, second, third, fourth] = html.split(' ').map(src => src.slice(1, -1));
        assert.equal(first, local('a.jpg'));
        assert.equal(second, local('site-example-com/a.jpg'));
        assert.equal(third, '__GHOST_URL__/content/images/cdn-example-com/b.jpg');
        assert.match(fourth, /^__GHOST_URL__\/content\/images\/base64-\w+\.jpg$/);
        assert.deepEqual(requested.sort(), [
            `${cdn}/b.jpg`,
            `${baseUrl}/content/images/a.jpg`,
            `${baseUrl}/content/images/site-example-com/a.jpg`
        ]);
    });

    it('lists assets without downloading or changing anything in `findOnlyMode`', async () => {
        const embedded = `data:image/jpeg;base64,${image.toString('base64')}`;
        const input = JSON.parse(readFileSync(exportPath, 'utf-8'));
        input.db[0].data.posts[1].html = `<img src="${embedded}"><img src="${cdn}/remote.jpg">`;
        const inputPath = join(tmpPath, 'input.json');
        writeFileSync(inputPath, JSON.stringify(input));
        await init(
            new AssetScraper(fileCache, inputPath, {
                domains: [cdn],
                baseUrl,
                findOnlyMode: true,
                processBase64Images: true
            })
        );

        const {data} = await runAndRead();

        assert.deepEqual(requested, []);
        assert.deepEqual([...scraper.foundItems].sort(), [...allFiles, embedded].sort());
        assert.deepEqual(data, input.db[0].data);
    });

    it('handles exports without optional tables, or with unreadable navigation', async () => {
        const inputPath = join(tmpPath, 'input.json');
        const settings = [
            {key: 'navigation', value: 'not json'},
            {key: 'secondary_navigation', value: null}
        ];
        for (const data of [{}, {posts: [], settings}]) {
            writeFileSync(inputPath, JSON.stringify({data}));
            await init(new AssetScraper(fileCache, inputPath, {baseUrl}));
            assert.deepEqual(await run(), []);
            scraper.close();
        }
        assert.deepEqual(requested, []);
    });

    it('needs the JSON file to be read first', async () => {
        scraper = new AssetScraper(fileCache, exportPath, {baseUrl});
        await assert.rejects(run(), /Call init\(\) before processing it/);
    });

    it('accepts data objects, directly or in `result.data`', async () => {
        const createData = () => ({
            posts: [{id: 1, title: 'Lorem', feature_image: `${cdn}/post.jpg`}],
            tags: [{id: 2, name: 'News', feature_image: `${cdn}/tag.jpg`}],
            settings: [{key: 'logo', value: `${cdn}/logo.jpg`}],
            custom_theme_settings: [{key: 'hero', type: 'image', value: `${cdn}/theme.jpg`}]
        });
        const data = createData();
        const nested = createData();

        for (const ctx of [data, {result: {data: nested}}]) {
            await init(new AssetScraper(fileCache, {domains: [cdn]}, ctx));
            assert.deepEqual(await run(), [
                '→ 1 post, 1 tag, site settings, theme settings',
                '✓ 1/4: Post: Lorem',
                '✓ 2/4: Tag: News',
                '✓ 3/4: Site settings',
                '✓ 4/4: Theme settings'
            ]);
            scraper.close();
        }

        for (const {posts, tags, settings, custom_theme_settings: themeSettings} of [data, nested]) {
            assert.deepEqual(
                [posts[0].feature_image, tags[0].feature_image, settings[0].value, themeSettings[0].value],
                ['post', 'tag', 'logo', 'theme'].map(name => `__GHOST_URL__/content/images/cdn-example-com/${name}.jpg`)
            );
        }
    });

    it('processes post meta once, even without a matching post', async () => {
        const createMeta = (id: number, postId?: number) => ({id, post_id: postId, og_image: `${cdn}/${id}.jpg`});
        const meta = [createMeta(1, 10), createMeta(2, 99), createMeta(3)];
        // Used for `__GHOST_URL__`, so processing a row twice would download its new path
        const options = {domains: [cdn], baseUrl, concurrency: 1};
        const posts = [{id: 10, title: 'Lorem'}, {title: 'No ID'}, {title: 'No ID either'}];
        await init(new AssetScraper(fileCache, options, {posts, posts_meta: meta}));

        assert.deepEqual(await run(), [
            '→ 3 posts, 1 post meta',
            '✓ 1/4: Post: Lorem',
            '✓ 2/4: Post: No ID',
            '✓ 3/4: Post: No ID either',
            '✓ 4/4: Post meta: 2'
        ]);
        assert.deepEqual(requested, [`${cdn}/1.jpg`, `${cdn}/3.jpg`, `${cdn}/2.jpg`]);
        for (const {id, og_image: ogImage} of meta) {
            assert.equal(ogImage, `__GHOST_URL__/content/images/cdn-example-com/${id}.jpg`);
        }
    });

    it('does the same from `getTasks()`', async () => {
        await init(new AssetScraper(fileCache, {domains: [cdn], baseUrl, concurrency: 1}, exportPath));
        const settings = {key: 'codeinjection_foot', value: null};

        // Nested as gctools does it
        const outputs: unknown[] = [];
        const runner = new Listr(
            [
                {
                    title: 'Fetch assets',
                    task: (_ctx, task) => {
                        const [assets] = scraper.getTasks();
                        return task.newListr(
                            [
                                {
                                    title: assets.title,
                                    task: (ctx, assetsTask) =>
                                        assets.task(ctx, {
                                            set output(output: any) {
                                                outputs.push(output);
                                                assetsTask.output = output;
                                            }
                                        })
                                }
                            ],
                            {exitOnError: false, concurrent: false}
                        );
                    }
                }
            ],
            {renderer: 'silent'}
        );
        await runner.run();

        assert.deepEqual(requested, allFiles);
        assert.equal(runner.tasks[0].subtasks[0].title, 'Assets');
        assert.equal(runner.tasks[0].subtasks[0].isCompleted(), true);
        assert.equal(outputs[0], '1/8: Post: Lorem Ipsum - lorem-ipsum');
        assert.ok(outputs.includes(`3/8: Tag: News - news: 1/1: ${baseUrl}/content/images/tag.jpg`));
        assert.equal(outputs.at(-1), null);
        await scraper.doSettingsObject([settings as any]);
        assert.equal(settings.value, null);
    });

    it('counts failed downloads from `getTasks()`, and throws other errors', async () => {
        const ctx = {posts: [{title: 'Lorem', feature_image: `${cdn}/post.jpg`}]};
        await init(new AssetScraper(fileCache, {domains: [cdn], strictErrors: true}, ctx));
        missing.push(`${cdn}/post.jpg`);
        const task: {output?: unknown} = {};
        await scraper.getTasks()[0].task({}, task);
        assert.equal(task.output, '1 failed');

        scraper.close();
        await init(new AssetScraper(fileCache, exportPath, {domains: [cdn], baseUrl, strictErrors: true}));
        missing.length = 0;
        scraper.storeMediaLocally = async () => {
            throw new Error('Disk full');
        };
        await assert.rejects(scraper.getTasks()[0].task({}, task), /Disk full/);
    });

    it('rejects a `baseUrl` that is not a full URL', () => {
        assert.throws(
            () => new AssetScraper(fileCache, exportPath, {baseUrl: 'site.example.com'}),
            /`baseUrl` must be a full URL/
        );
    });

    it('rejects options without anything to scrape', () => {
        assert.throws(() => new AssetScraper(fileCache, exportPath), /requires either `domains`/);
    });
});
