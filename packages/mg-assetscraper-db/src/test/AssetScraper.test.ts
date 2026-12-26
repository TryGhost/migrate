import assert from 'node:assert/strict';
import {describe, it, after, before, beforeEach, afterEach} from 'node:test';
import {readFile, writeFile, copyFile} from 'node:fs/promises';
import fs, {chownSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import nock from 'nock';
import {Queue} from '@tryghost/mg-queue';
import fsUtils from '@tryghost/mg-fs-utils';
import AssetScraper from '../index.js';
import {createDisplayRunner, runSubtasks} from './helpers.js';

const __dirname = new URL('.', import.meta.url).pathname;
const fixturesPath = join(__dirname, '../../src/test/fixtures');

// Keep the cache inside a throwaway dir rather than the user's real cache
// location, which `CACHE_PATH` may point at
const tmpPath = join(tmpdir(), `assetscraper-tests-${Date.now()}`);

describe('Asset Scraper', () => {
    let fileCache: any;
    let jpgImageBuffer: Buffer;

    // Test helpers
    async function createScraper(options: any = {}, ctx: any = {}) {
        const defaultOptions = {domains: ['https://example.com']};
        const scraper = new AssetScraper(fileCache, {...defaultOptions, ...options}, ctx);
        await scraper.init();
        return scraper;
    }

    function mockImage(path = '/image.jpg', buffer?: Buffer) {
        return nock('https://example.com')
            .get(path)
            .reply(200, buffer || jpgImageBuffer);
    }
    let avifImageBuffer: Buffer;
    let heicImageBuffer: Buffer;
    let tiffImageBuffer: Buffer;
    let mp4VideoBuffer: Buffer;
    let mp3AudioBuffer: Buffer;

    before(async () => {
        jpgImageBuffer = await readFile(join(fixturesPath, '/image.jpg'));
        avifImageBuffer = await readFile(join(fixturesPath, '/image.avif'));
        heicImageBuffer = await readFile(join(fixturesPath, '/image.heic'));
        // Generate a small TIFF fixture at runtime to avoid checking in a binary file
        const sharp = (await import('sharp')).default;
        tiffImageBuffer = await sharp({
            create: {width: 8, height: 8, channels: 3, background: {r: 255, g: 0, b: 0}}
        })
            .tiff()
            .toBuffer();
        mp4VideoBuffer = await readFile(join(fixturesPath, '/video.mp4'));
        mp3AudioBuffer = await readFile(join(fixturesPath, '/audio.mp3'));
    });

    beforeEach(async () => {
        fileCache = new fsUtils.FileCache('assetscraper-tests', {tmpPath});
    });

    afterEach(async () => {
        await fileCache.emptyCurrentCacheDir();
    });

    after(() => {
        rmSync(tmpPath, {recursive: true, force: true});
    });

    it('Runs tasks for a whole file', async () => {
        const requestMock = nock('https://example.com').get('/image.jpg').reply(200, jpgImageBuffer);

        const options = {
            domains: ['https://example.com']
        };
        const ctx: any = {
            posts: [
                {
                    id: 123,
                    lexical:
                        '{"root":{"children":[{"type":"image","version":1,"src":"https://example.com/image.jpg","width":1480,"height":486,"title":"","alt":"","caption":"","cardWidth":"regular","href":""}],"direction":null,"format":"","indent":0,"type":"root","version":1}}'
                }
            ],
            posts_meta: [
                {
                    id: 123,
                    og_image: 'https://example.com/image.jpg',
                    twitter_image: 'https://example.com/image.jpg'
                }
            ],
            tags: [
                {
                    id: 123,
                    feature_image: 'https://example.com/image.jpg',
                    og_image: 'https://example.com/image.jpg',
                    twitter_image: 'https://example.com/image.jpg',
                    codeinjection_head: '<style>.block {background: url(https://example.com/image.jpg);}</style>',
                    codeinjection_foot: '<style>.block {background: url(https://example.com/image.jpg);}</style>'
                }
            ],
            users: [
                {
                    id: 123,
                    profile_image: 'https://example.com/image.jpg',
                    cover_image: 'https://example.com/image.jpg'
                }
            ],
            settings: [
                {
                    key: 'og_image',
                    value: 'https://example.com/image.jpg'
                },
                {
                    key: 'twitter_image',
                    value: 'https://example.com/image.jpg'
                },
                {
                    key: 'codeinjection_head',
                    value: '<style>.block {background: url(https://example.com/image.jpg);}</style>'
                },
                {
                    key: 'codeinjection_foot',
                    value: '<style>.block {background: url(https://example.com/image.jpg);}</style>'
                }
            ]
        };

        const assetScraper = new AssetScraper(fileCache, options, ctx);
        await assetScraper.init();
        await runSubtasks(() => assetScraper.processJson());

        assert.ok(requestMock.isDone());
        assert.deepEqual(ctx, {
            posts: [
                {
                    id: 123,
                    lexical:
                        '{"root":{"children":[{"type":"image","version":1,"src":"__GHOST_URL__/content/images/example-com/image.jpg","width":1480,"height":486,"title":"","alt":"","caption":"","cardWidth":"regular","href":""}],"direction":null,"format":"","indent":0,"type":"root","version":1}}'
                }
            ],
            posts_meta: [
                {
                    id: 123,
                    og_image: '__GHOST_URL__/content/images/example-com/image.jpg',
                    twitter_image: '__GHOST_URL__/content/images/example-com/image.jpg'
                }
            ],
            tags: [
                {
                    id: 123,
                    feature_image: '__GHOST_URL__/content/images/example-com/image.jpg',
                    og_image: '__GHOST_URL__/content/images/example-com/image.jpg',
                    twitter_image: '__GHOST_URL__/content/images/example-com/image.jpg',
                    codeinjection_head:
                        '<style>.block {background: url(__GHOST_URL__/content/images/example-com/image.jpg);}</style>',
                    codeinjection_foot:
                        '<style>.block {background: url(__GHOST_URL__/content/images/example-com/image.jpg);}</style>'
                }
            ],
            users: [
                {
                    id: 123,
                    profile_image: '__GHOST_URL__/content/images/example-com/image.jpg',
                    cover_image: '__GHOST_URL__/content/images/example-com/image.jpg'
                }
            ],
            settings: [
                {
                    key: 'og_image',
                    value: '__GHOST_URL__/content/images/example-com/image.jpg'
                },
                {
                    key: 'twitter_image',
                    value: '__GHOST_URL__/content/images/example-com/image.jpg'
                },
                {
                    key: 'codeinjection_head',
                    value: '<style>.block {background: url(__GHOST_URL__/content/images/example-com/image.jpg);}</style>'
                },
                {
                    key: 'codeinjection_foot',
                    value: '<style>.block {background: url(__GHOST_URL__/content/images/example-com/image.jpg);}</style>'
                }
            ]
        });
    });

    it('Finds in Lexical', async () => {
        const requestMock = mockImage();
        const postObj = {
            id: 123,
            lexical:
                '{"root":{"children":[{"type":"image","version":1,"src":"https://example.com/image.jpg","width":322,"height":272,"title":"","alt":"","caption":"","cardWidth":"regular","href":""},{"type":"image","version":1,"src":"https://example.com/image.jpg","width":322,"height":272,"title":"","alt":"","caption":"","cardWidth":"regular","href":""},{"children":[],"direction":null,"format":"","indent":0,"type":"paragraph","version":1}],"direction":null,"format":"","indent":0,"type":"root","version":1}}'
        };

        const assetScraper = await createScraper({domains: ['https://example.com', 'https://video-service.com']});
        await assetScraper.inlinePostTagUserObject(postObj);

        assert.equal(
            postObj.lexical,
            '{"root":{"children":[{"type":"image","version":1,"src":"__GHOST_URL__/content/images/example-com/image.jpg","width":322,"height":272,"title":"","alt":"","caption":"","cardWidth":"regular","href":""},{"type":"image","version":1,"src":"__GHOST_URL__/content/images/example-com/image.jpg","width":322,"height":272,"title":"","alt":"","caption":"","cardWidth":"regular","href":""},{"children":[],"direction":null,"format":"","indent":0,"type":"paragraph","version":1}],"direction":null,"format":"","indent":0,"type":"root","version":1}}'
        );
        assert.ok(requestMock.isDone());
    });

    it('Finds in a Lexical HTML card', async () => {
        const requestMock = mockImage();
        const postObj = {
            id: 123,
            lexical:
                '{"root":{"children":[{"type":"html","version":1,"html":"<a href="https://example.com/image.jpg">Image</a><img src="https://example.com/image.jpg" /><img data-src="https://example.com/image.jpg" /><picture><source srcset="https://example.com/image.jpg, https://example.com/image.jpg 1.5x"><source srcset="https://example.com/image.jpg, https://example.com/image.jpg 2x"><img src="https://example.com/image.jpg"></picture><video poster="https://example.com/image.jpg" src="https://example.com/image.jpg"></video><video"><source src="https://example.com/image.jpg"><source src="https://example.com/image.jpg"></video><audio src="https://example.com/image.jpg"></audio><audio><source src="https://example.com/image.jpg"><source src="https://example.com/image.jpg"></audio><p style="background: url(https://example.com/image.jpg);"></p><p style="background: url(\'https://example.com/image.jpg\');"></p><p style="background-image: url(https://example.com/image.jpg);"></p><p style="background-image: url(\'https://example.com/image.jpg\');"></p>","visibility":{"showOnEmail":true,"showOnWeb":true,"segment":""}},{"children":[],"direction":null,"format":"","indent":0,"type":"paragraph","version":1}],"direction":null,"format":"","indent":0,"type":"root","version":1}}'
        };

        const assetScraper = await createScraper();
        await assetScraper.inlinePostTagUserObject(postObj);

        assert.ok(requestMock.isDone());
        assert.equal(
            postObj.lexical,
            `{"root":{"children":[{"type":"html","version":1,"html":"<a href="__GHOST_URL__/content/images/example-com/image.jpg">Image</a><img src="__GHOST_URL__/content/images/example-com/image.jpg" /><img data-src="__GHOST_URL__/content/images/example-com/image.jpg" /><picture><source srcset="__GHOST_URL__/content/images/example-com/image.jpg, __GHOST_URL__/content/images/example-com/image.jpg 1.5x"><source srcset="__GHOST_URL__/content/images/example-com/image.jpg, __GHOST_URL__/content/images/example-com/image.jpg 2x"><img src="__GHOST_URL__/content/images/example-com/image.jpg"></picture><video poster="__GHOST_URL__/content/images/example-com/image.jpg" src="__GHOST_URL__/content/images/example-com/image.jpg"></video><video"><source src="__GHOST_URL__/content/images/example-com/image.jpg"><source src="__GHOST_URL__/content/images/example-com/image.jpg"></video><audio src="__GHOST_URL__/content/images/example-com/image.jpg"></audio><audio><source src="__GHOST_URL__/content/images/example-com/image.jpg"><source src="__GHOST_URL__/content/images/example-com/image.jpg"></audio><p style="background: url(__GHOST_URL__/content/images/example-com/image.jpg);"></p><p style="background: url('__GHOST_URL__/content/images/example-com/image.jpg');"></p><p style="background-image: url(__GHOST_URL__/content/images/example-com/image.jpg);"></p><p style="background-image: url('__GHOST_URL__/content/images/example-com/image.jpg');"></p>","visibility":{"showOnEmail":true,"showOnWeb":true,"segment":""}},{"children":[],"direction":null,"format":"","indent":0,"type":"paragraph","version":1}],"direction":null,"format":"","indent":0,"type":"root","version":1}}`
        );
    });

    it('Finds in a Lexical Markdown card', async () => {
        const requestMock = mockImage();
        const postObj = {
            id: 123,
            lexical:
                '{"root":{"children":[{"type":"markdown","version":1,"markdown":"[Image](https://example.com/image.jpg)\n![](https://example.com/image.jpg)\n<a href="https://example.com/image.jpg">Image</a>\n<img src="https://example.com/image.jpg" />"},{"children":[],"direction":null,"format":"","indent":0,"type":"paragraph","version":1}],"direction":null,"format":"","indent":0,"type":"root","version":1}}'
        };

        const assetScraper = await createScraper();
        await assetScraper.inlinePostTagUserObject(postObj);

        assert.ok(requestMock.isDone());
        assert.equal(
            postObj.lexical,
            '{"root":{"children":[{"type":"markdown","version":1,"markdown":"[Image](__GHOST_URL__/content/images/example-com/image.jpg)\n![](__GHOST_URL__/content/images/example-com/image.jpg)\n<a href="__GHOST_URL__/content/images/example-com/image.jpg">Image</a>\n<img src="__GHOST_URL__/content/images/example-com/image.jpg" />"},{"children":[],"direction":null,"format":"","indent":0,"type":"paragraph","version":1}],"direction":null,"format":"","indent":0,"type":"root","version":1}}'
        );
    });

    it('Does other post object', async () => {
        const requestMock = nock('https://example.com')
            .get('/image.jpg')
            .reply(200, jpgImageBuffer)
            .get('/other.jpg')
            .reply(200, jpgImageBuffer);

        const postObj = {
            feature_image: 'https://example.com/image.jpg',
            codeinjection_head: '<style>.block {background: url(https://example.com/other.jpg);}</style>'
        };

        const assetScraper = await createScraper();
        await assetScraper.inlinePostTagUserObject(postObj);

        assert.ok(requestMock.isDone());
        assert.equal(postObj.feature_image, '__GHOST_URL__/content/images/example-com/image.jpg');
        assert.equal(
            postObj.codeinjection_head,
            '<style>.block {background: url(__GHOST_URL__/content/images/example-com/other.jpg);}</style>'
        );
    });

    it('Does post meta', async () => {
        const requestMock = mockImage();
        const postObj = {
            id: 123,
            og_image: 'https://example.com/image.jpg',
            twitter_image: 'https://example.com/image.jpg'
        };

        const assetScraper = await createScraper();
        await assetScraper.inlinePostTagUserObject(postObj);

        assert.ok(requestMock.isDone());
        assert.equal(postObj.og_image, '__GHOST_URL__/content/images/example-com/image.jpg');
        assert.equal(postObj.twitter_image, '__GHOST_URL__/content/images/example-com/image.jpg');
    });

    it('Does users', async () => {
        const requestMock = mockImage();
        const usersObj = {
            id: 123,
            profile_image: 'https://example.com/image.jpg',
            cover_image: 'https://example.com/image.jpg'
        };

        const assetScraper = await createScraper();
        await assetScraper.inlinePostTagUserObject(usersObj);

        assert.ok(requestMock.isDone());
        assert.equal(usersObj.profile_image, '__GHOST_URL__/content/images/example-com/image.jpg');
        assert.equal(usersObj.cover_image, '__GHOST_URL__/content/images/example-com/image.jpg');
    });

    it('Does tags', async () => {
        const requestMock = mockImage();
        const tagsObj = {
            id: 123,
            feature_image: 'https://example.com/image.jpg',
            og_image: 'https://example.com/image.jpg',
            twitter_image: 'https://example.com/image.jpg',
            codeinjection_head: '<style>.block {background: url(https://example.com/image.jpg);}</style>',
            codeinjection_foot: '<style>.block {background: url(https://example.com/image.jpg);}</style>'
        };

        const assetScraper = await createScraper();
        await assetScraper.inlinePostTagUserObject(tagsObj);

        assert.ok(requestMock.isDone());
        assert.equal(tagsObj.feature_image, '__GHOST_URL__/content/images/example-com/image.jpg');
        assert.equal(tagsObj.og_image, '__GHOST_URL__/content/images/example-com/image.jpg');
        assert.equal(tagsObj.twitter_image, '__GHOST_URL__/content/images/example-com/image.jpg');
        assert.equal(
            tagsObj.codeinjection_head,
            '<style>.block {background: url(__GHOST_URL__/content/images/example-com/image.jpg);}</style>'
        );
        assert.equal(
            tagsObj.codeinjection_foot,
            '<style>.block {background: url(__GHOST_URL__/content/images/example-com/image.jpg);}</style>'
        );
    });

    it('Does settings', async () => {
        const requestMock = mockImage();
        const settingsObj = [
            {
                key: 'codeinjection_head',
                value: '<style>.block {background: url(https://example.com/image.jpg);}</style>'
            },
            {
                key: 'codeinjection_foot',
                value: '<style>.block {background: url(https://example.com/image.jpg);}</style>'
            },
            {key: 'og_image', value: 'https://example.com/image.jpg'},
            {key: 'twitter_image', value: 'https://example.com/image.jpg'}
        ];

        const assetScraper = await createScraper();
        await assetScraper.doSettingsObject(settingsObj);

        assert.ok(requestMock.isDone());
        assert.deepEqual(settingsObj, [
            {
                key: 'codeinjection_head',
                value: '<style>.block {background: url(__GHOST_URL__/content/images/example-com/image.jpg);}</style>'
            },
            {
                key: 'codeinjection_foot',
                value: '<style>.block {background: url(__GHOST_URL__/content/images/example-com/image.jpg);}</style>'
            },
            {key: 'og_image', value: '__GHOST_URL__/content/images/example-com/image.jpg'},
            {key: 'twitter_image', value: '__GHOST_URL__/content/images/example-com/image.jpg'}
        ]);
    });

    it('Does newsletter settings', async () => {
        const requestMock = mockImage('/header.jpg');
        const newslettersObj = [{header_image: 'https://example.com/header.jpg'}];

        const assetScraper = await createScraper();
        await assetScraper.doNewslettersObject(newslettersObj);

        assert.ok(requestMock.isDone());
        assert.equal(newslettersObj[0].header_image, '__GHOST_URL__/content/images/example-com/header.jpg');
    });

    it('Does custom theme settings', async () => {
        const requestMock = mockImage('/logo.jpg');
        const settingsObj = [
            {
                id: '123456783969a0004d9d3722',
                theme: 'dawn',
                key: 'white_logo_for_dark_mode',
                type: 'image',
                value: '__GHOST_URL__/logo.jpg'
            }
        ];

        const assetScraper = await createScraper({baseUrl: 'https://example.com'});
        await assetScraper.doCustomThemeSettingsObject(settingsObj);

        assert.ok(requestMock.isDone());
        assert.equal(settingsObj[0].value, '__GHOST_URL__/content/images/example-com/logo.jpg');
    });

    it('Does snippets', async () => {
        const requestMock = mockImage();
        const snippetObj = {
            id: '6238521c2b4615001234abcd',
            name: 'My Image Snippet',
            created_at: '2022-03-21T10:23:24.000Z',
            updated_at: '2023-06-07T10:37:07.000Z',
            lexical:
                '{"namespace":"KoenigEditor","nodes":[{"type":"image","src":"https://example.com/image.jpg","width":367,"height":790}],"syncedAt":"2023-06-07T10:37:07.233Z"}'
        };

        const assetScraper = await createScraper();
        await assetScraper.inlinePostTagUserObject(snippetObj);

        assert.ok(requestMock.isDone());
        assert.equal(
            snippetObj.lexical,
            '{"namespace":"KoenigEditor","nodes":[{"type":"image","src":"__GHOST_URL__/content/images/example-com/image.jpg","width":367,"height":790}],"syncedAt":"2023-06-07T10:37:07.233Z"}'
        );
    });

    describe('File name handling', () => {
        it('Handles extension change by supplying a new extension', async () => {
            const assetScraper = await createScraper({});

            let result = await assetScraper.resolveFileName(
                'https://substackcdn.com/image/fetch/f_auto,q_auto:good,fl_progressive:steep/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Fpublic%2Fimages%2F3daf5acd-abcd-1234-efgh-56784b5435ef_3024x4032.heic',
                'images',
                '.webp'
            );

            assert.equal(
                result.filename,
                'substackcdn-com/image/fetch/f_auto-q_auto-good-fl_progressive-steep/https-/substack-post-media-s3-amazonaws-com/public/images/3daf5acd-abcd-1234-efgh-56784b5435ef_3024x4032.webp'
            );
            assert.equal(
                result.outputPath,
                '/content/images/substackcdn-com/image/fetch/f_auto-q_auto-good-fl_progressive-steep/https-/substack-post-media-s3-amazonaws-com/public/images/3daf5acd-abcd-1234-efgh-56784b5435ef_3024x4032.webp'
            );
        });

        it('Handles extension change with query params', async () => {
            const assetScraper = await createScraper({});

            let result = await assetScraper.resolveFileName(
                'https://example.com/path/to/photo.jpg?w=100&h=100',
                'images',
                '.webp'
            );

            assert.equal(result.filename, 'example-com/path/to/photo-w-100-h-100.webp');
            assert.equal(result.outputPath, '/content/images/example-com/path/to/photo-w-100-h-100.webp');
        });

        it('Moves query params before extension', async () => {
            const assetScraper = await createScraper({});

            let result = await assetScraper.resolveFileName(
                'https://example.com/path/to/photo.jpg?w=100&h=100',
                'images'
            );

            assert.equal(result.filename, 'example-com/path/to/photo-w-100-h-100.jpg');
            assert.equal(result.outputPath, '/content/images/example-com/path/to/photo-w-100-h-100.jpg');
        });

        it('Moves query params and hash before extension', async () => {
            const assetScraper = await createScraper({});

            let result = await assetScraper.resolveFileName(
                'https://i0.wp.com/abcd1234.example.com/wp/2022/06/1234_photo-01.jpg?ssl=1&w=200#anchor',
                'images'
            );

            assert.equal(
                result.filename,
                'i0-wp-com/abcd1234-example-com/wp/2022/06/1234_photo-01-ssl-1-w-200-anchor.jpg'
            );
            assert.equal(
                result.outputPath,
                '/content/images/i0-wp-com/abcd1234-example-com/wp/2022/06/1234_photo-01-ssl-1-w-200-anchor.jpg'
            );
        });

        it('Converts ? into slash', async () => {
            const assetScraper = await createScraper({});

            const result = await assetScraper.resolveFileName(
                'https://example.com/wp-content/uploads/2022/08/fdda1c2647f448219b8abb28a3892df6.jpg?imageView2/1/w/1080/h/720/format/jpg',
                'images'
            );

            assert.equal(
                result.filename,
                'example-com/wp-content/uploads/2022/08/fdda1c2647f448219b8abb28a3892df6/imageView2/1/w/1080/h/720/format-imageview2-1-w-1080-h-720-format.jpg'
            );
        });

        it('Moves hash before extension', async () => {
            const assetScraper = await createScraper({});

            let result = await assetScraper.resolveFileName(
                'https://example.com/path/to/photo.jpg#lorem=ipsum',
                'images'
            );

            assert.equal(result.filename, 'example-com/path/to/photo-lorem-ipsum.jpg');
        });

        it('Will transform relative to absolute', async () => {
            const assetScraper = await createScraper({baseUrl: 'https://example.com'});

            const result = await assetScraper.normalizeUrl('/content/images/photo.jpg');

            assert.equal(result, 'https://example.com/content/images/photo.jpg');
        });

        it('Will transform protocolless to absolute', async () => {
            const assetScraper = await createScraper({baseUrl: 'https://example.com'});

            const result = await assetScraper.normalizeUrl('//example.com/content/images/photo.jpg');

            assert.equal(result, 'https://example.com/content/images/photo.jpg');
        });

        it('Will transform __GHOST_URL__ to absolute', async () => {
            const assetScraper = await createScraper({baseUrl: 'https://example.com'});

            const result = await assetScraper.normalizeUrl('__GHOST_URL__/content/images/photo.jpg');

            assert.equal(result, 'https://example.com/content/images/photo.jpg');
        });

        it('Will transform __GHOST_URL__ to absolute with a sub domain', async () => {
            const assetScraper = await createScraper({baseUrl: 'https://sub.example.com'});

            const result = await assetScraper.normalizeUrl('__GHOST_URL__/content/images/photo.jpg');

            assert.equal(result, 'https://sub.example.com/content/images/photo.jpg');
        });

        it('Will transform __GHOST_URL__ to absolute with a subdirectory', async () => {
            const assetScraper = await createScraper({baseUrl: 'https://example.com/dir/'});

            const result = await assetScraper.normalizeUrl('__GHOST_URL__/content/images/photo.jpg');

            assert.equal(result, 'https://example.com/dir/content/images/photo.jpg');
        });

        it('Accepts URls with encoded characters', async () => {
            const assetScraper = await createScraper({});

            const result = await assetScraper.resolveFileName('https://example.com/path/to/你好.jpg', 'images');

            assert.equal(result.filename, 'example-com/path/to/ni_hao.jpg');
        });

        it('Handles special characters in the pathname', async () => {
            const assetScraper = await createScraper({});

            const result = await assetScraper.resolveFileName(
                'https://examplecdn.com/image/fetch/$s_!1mim!,w_2500,h_1308,c_fill,f_webp,q_auto:good,fl_progressive:steep,g_center/https%3A%2F%2Fexample-post-media.s3.amazonaws.com%2Fpublic%2Fimages%2Fee231da2-1234-5678-abcd-1c7a03b112ab_6000x4000.jpeg',
                'images'
            );

            assert.equal(
                result.filename,
                'examplecdn-com/image/fetch/s_-1mim-w_2500-h_1308-c_fill-f_webp-q_auto-good-fl_progressive-steep-g_center/https-/example-post-media-s3-amazonaws-com/public/images/ee231da2-1234-5678-abcd-1c7a03b112ab_6000x4000.jpg'
            );
        });

        it.todo('test replaceSrc else');
    });

    describe('Local file system', () => {
        it.todo('test storeMediaLocally to return null if no media or mime');
        it.todo('test storeMediaLocally to set `folder` if matches files mime');
        it.todo('test storeMediaLocally to return null if no folder set');
    });

    describe('Fetching methods', () => {
        it('getRemoteMedia', async () => {
            const requestMock = nock('https://example.com')
                .get('/image.jpg')
                .twice()
                .replyWithError('a bad thing happened');

            const assetScraper = await createScraper({});

            await assert.rejects(
                async () => {
                    await assetScraper.getRemoteMedia('https://example.com/image.jpg');
                },
                {
                    name: 'InternalServerError',
                    message: 'Failed to get remote media'
                }
            );
            assert.ok(requestMock.isDone());
        });

        it('getRemoteMedia follows cookie-gated redirects', async () => {
            // Simulate a server that 302s with a Set-Cookie, then serves the file
            // when the cookie is present on the follow-up request
            const requestMock = nock('https://example.com')
                .get('/audio.mp3')
                .reply(302, '', {
                    'set-cookie': 'mplk=abc123; expires=Thu, 01 Jan 2099 00:00:00 GMT; Max-Age=5',
                    location: '/audio.mp3'
                })
                .get('/audio.mp3')
                .matchHeader('cookie', 'mplk=abc123')
                .reply(200, mp3AudioBuffer, {'content-type': 'audio/mpeg'});

            const assetScraper = await createScraper({});
            const response = await assetScraper.getRemoteMedia('https://example.com/audio.mp3');

            assert.ok(requestMock.isDone());
            assert.equal(response.statusCode, 200);
            assert.equal(response.headers['content-type'], 'audio/mpeg');
            assert.ok(Buffer.isBuffer(response.body));
            assert.ok(response.body.length > 0);
        });

        it('extractFileDataFromResponse', async () => {
            const requestMock = mockImage();
            const assetScraper = await createScraper({});

            const response = await assetScraper.getRemoteMedia('https://example.com/image.jpg');
            const responseData: any = await assetScraper.extractFileDataFromResponse(
                'https://example.com/image.jpg',
                response
            );

            assert.ok(requestMock.isDone());
            assert.equal(responseData.fileBuffer.constructor.name, 'Buffer');
            assert.equal(responseData.fileName, 'image.jpg');
            assert.equal(responseData.fileMime, 'image/jpeg');
            assert.equal(responseData.extension, '.jpg');
        });

        it('extractFileDataFromResponse avif to webp', async () => {
            const requestMock = nock('https://example.com')
                .get('/assets/2025/03/photo.avif')
                .reply(200, avifImageBuffer);

            const assetScraper = await createScraper({});

            const response = await assetScraper.getRemoteMedia('https://example.com/assets/2025/03/photo.avif');
            const responseData: any = await assetScraper.extractFileDataFromResponse(
                'https://example.com/assets/2025/03/photo.avif',
                response
            );

            assert.ok(requestMock.isDone());
            assert.equal(responseData.fileBuffer.constructor.name, 'Buffer');
            assert.equal(responseData.fileName, 'photo.webp');
            assert.equal(responseData.fileMime, 'image/webp');
            assert.equal(responseData.extension, '.webp');
        });

        it('extractFileDataFromResponse heic to jpg', async () => {
            const requestMock = nock('https://example.com')
                .get('/assets/2025/03/photo.heic')
                .reply(200, heicImageBuffer);

            const assetScraper = await createScraper({});

            const response = await assetScraper.getRemoteMedia('https://example.com/assets/2025/03/photo.heic');
            const responseData: any = await assetScraper.extractFileDataFromResponse(
                'https://example.com/assets/2025/03/photo.heic',
                response
            );

            assert.ok(requestMock.isDone());
            assert.equal(responseData.fileBuffer.constructor.name, 'Buffer');
            assert.equal(responseData.fileName, 'photo.jpg');
            assert.equal(responseData.fileMime, 'image/jpeg');
            assert.equal(responseData.extension, '.jpg');
        });

        it('extractFileDataFromResponse tiff to webp', async () => {
            const requestMock = nock('https://example.com')
                .get('/assets/2025/03/photo.tif')
                .reply(200, tiffImageBuffer);

            const assetScraper = await createScraper({});

            const response = await assetScraper.getRemoteMedia('https://example.com/assets/2025/03/photo.tif');
            const responseData: any = await assetScraper.extractFileDataFromResponse(
                'https://example.com/assets/2025/03/photo.tif',
                response
            );

            assert.ok(requestMock.isDone());
            assert.equal(responseData.fileBuffer.constructor.name, 'Buffer');
            assert.equal(responseData.fileName, 'photo.webp');
            assert.equal(responseData.fileMime, 'image/webp');
            assert.equal(responseData.extension, '.webp');
        });

        it('extractFileDataFromResponse falls back to content-type header and URL extension', async () => {
            const assetScraper = await createScraper({});

            // Simulate a response where fileTypeFromBuffer cannot detect the type
            // (e.g. an MP3 without recognizable magic bytes) but the content-type header is set
            const response = {
                body: Buffer.from('not-a-recognizable-binary-format'),
                headers: {'content-type': 'audio/mpeg'},
                statusCode: 200
            };

            const responseData: any = await assetScraper.extractFileDataFromResponse(
                'https://example.com/podcast.mp3',
                response
            );

            assert.ok(responseData);
            assert.equal(responseData.fileMime, 'audio/mpeg');
            assert.equal(responseData.fileName, 'podcast.mp3');
            assert.equal(responseData.extension, '.mp3');
        });

        it.todo('Will follow redirects');
        it.todo('test extractFileDataFromResponse to get data from the header is buffer fails');
        it.todo('test extractFileDataFromResponse to return null if no extension or mime');
        it.todo('test downloadExtractSave if no response');
        it.todo('test downloadExtractSave if no file path');
    });

    describe('Finds in Post HTML', () => {
        it('a href', async () => {
            const requestMock = mockImage();
            const postObj = {html: '<a href="https://example.com/image.jpg">Image</a>'};

            const assetScraper = await createScraper({domains: ['https://example.com', 'https://video-service.com']});
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.equal(postObj.html, '<a href="__GHOST_URL__/content/images/example-com/image.jpg">Image</a>');
            assert.ok(requestMock.isDone());
        });

        it('img src', async () => {
            const requestMock = mockImage();
            const postObj = {html: '<img src="https://example.com/image.jpg" />'};

            const assetScraper = await createScraper({domains: ['https://example.com', 'https://video-service.com']});
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.equal(postObj.html, '<img src="__GHOST_URL__/content/images/example-com/image.jpg" />');
            assert.ok(requestMock.isDone());
        });

        it('img data-src', async () => {
            const requestMock = mockImage();
            const postObj = {html: '<img data-src="https://example.com/image.jpg" />'};

            const assetScraper = await createScraper({domains: ['https://example.com', 'https://video-service.com']});
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.equal(postObj.html, '<img data-src="__GHOST_URL__/content/images/example-com/image.jpg" />');
            assert.ok(requestMock.isDone());
        });

        it('picture source data-src', async () => {
            const requestMock = nock('https://example.com')
                .get('/image-768.jpg')
                .reply(200, jpgImageBuffer)
                .get('/image-768-1.5x.jpg')
                .reply(200, jpgImageBuffer)
                .get('/image-480.jpg')
                .reply(200, jpgImageBuffer)
                .get('/image-480-2x.jpg')
                .reply(200, jpgImageBuffer)
                .get('/image-320.jpg')
                .reply(200, jpgImageBuffer);

            const postObj = {
                html: '<picture><source srcset="https://example.com/image-768.jpg, https://example.com/image-768-1.5x.jpg 1.5x"><source srcset="https://example.com/image-480.jpg, https://example.com/image-480-2x.jpg 2x"><img src="https://example.com/image-320.jpg"></picture>'
            };

            const assetScraper = await createScraper();
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.equal(
                postObj.html,
                '<picture><source srcset="__GHOST_URL__/content/images/example-com/image-768.jpg, __GHOST_URL__/content/images/example-com/image-768-1-5x.jpg 1.5x"><source srcset="__GHOST_URL__/content/images/example-com/image-480.jpg, __GHOST_URL__/content/images/example-com/image-480-2x.jpg 2x"><img src="__GHOST_URL__/content/images/example-com/image-320.jpg"></picture>'
            );
            assert.ok(requestMock.isDone());
        });

        it('video src & poster', async () => {
            const requestMock = nock('https://example.com')
                .get('/path/to/poster.jpg')
                .reply(200, jpgImageBuffer)
                .get('/flowers.mp4')
                .reply(200, mp4VideoBuffer);

            const postObj = {
                html: '<video poster="https://example.com/path/to/poster.jpg" src="https://example.com/flowers.mp4"></video>'
            };

            const assetScraper = await createScraper();
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.equal(
                postObj.html,
                '<video poster="__GHOST_URL__/content/images/example-com/path/to/poster.jpg" src="__GHOST_URL__/content/media/example-com/flowers.mp4"></video>'
            );
            assert.ok(requestMock.isDone());
        });

        it('video source', async () => {
            const requestMock = nock('https://example.com')
                .get('/one.mp4')
                .reply(200, mp4VideoBuffer)
                .get('/two.mp4')
                .reply(200, mp4VideoBuffer);

            const postObj = {
                html: '<video"><source src="https://example.com/one.mp4"><source src="https://example.com/two.mp4"></video>'
            };

            const assetScraper = await createScraper();
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.equal(
                postObj.html,
                '<video"><source src="__GHOST_URL__/content/media/example-com/one.mp4"><source src="__GHOST_URL__/content/media/example-com/two.mp4"></video>'
            );
            assert.ok(requestMock.isDone());
        });

        it('audio src', async () => {
            const requestMock = nock('https://example.com').get('/podcast.mp3').reply(200, mp3AudioBuffer);

            const postObj = {html: '<audio src="https://example.com/podcast.mp3"></audio>'};

            const assetScraper = await createScraper();
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.equal(postObj.html, '<audio src="__GHOST_URL__/content/media/example-com/podcast.mp3"></audio>');
            assert.ok(requestMock.isDone());
        });

        it('audio source', async () => {
            const requestMock = nock('https://example.com')
                .get('/one.mp3')
                .reply(200, mp3AudioBuffer)
                .get('/two.mp3')
                .reply(200, mp3AudioBuffer);

            const postObj = {
                html: '<audio><source src="https://example.com/one.mp3"><source src="https://example.com/two.mp3"></audio>'
            };

            const assetScraper = await createScraper();
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.equal(
                postObj.html,
                '<audio><source src="__GHOST_URL__/content/media/example-com/one.mp3"><source src="__GHOST_URL__/content/media/example-com/two.mp3"></audio>'
            );
            assert.ok(requestMock.isDone());
        });

        it('background', async () => {
            const requestMock = nock('https://example.com')
                .get('/image.jpg')
                .reply(200, jpgImageBuffer)
                .get('/other.jpg')
                .reply(200, jpgImageBuffer);

            const postObj = {
                html: '<p style="background: url(https://example.com/image.jpg);"></p><p style="background: url(\'https://example.com/other.jpg\');"></p>'
            };

            const assetScraper = await createScraper();
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.equal(
                postObj.html,
                '<p style="background: url(__GHOST_URL__/content/images/example-com/image.jpg);"></p><p style="background: url(\'__GHOST_URL__/content/images/example-com/other.jpg\');"></p>'
            );
            assert.ok(requestMock.isDone());
        });

        it('background-image', async () => {
            const requestMock = nock('https://example.com')
                .get('/image.jpg')
                .reply(200, jpgImageBuffer)
                .get('/other.jpg')
                .reply(200, jpgImageBuffer);

            const postObj = {
                html: `<p style="background-image: url(https://example.com/image.jpg);"></p><p style="background-image: url('https://example.com/other.jpg');"></p>`
            };

            const assetScraper = await createScraper();
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.equal(
                postObj.html,
                `<p style="background-image: url(__GHOST_URL__/content/images/example-com/image.jpg);"></p><p style="background-image: url('__GHOST_URL__/content/images/example-com/other.jpg');"></p>`
            );
            assert.ok(requestMock.isDone());
        });

        it('Does links in content', async () => {
            const requestMock = mockImage();
            const postObj = {
                html: `<a href="https://example.com/image.jpg">https://example.com/image.jpg</a>`
            };

            const assetScraper = await createScraper();
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.equal(
                postObj.html,
                `<a href="__GHOST_URL__/content/images/example-com/image.jpg">__GHOST_URL__/content/images/example-com/image.jpg</a>`
            );
            assert.ok(requestMock.isDone());
        });
    });

    describe('Base64 image processing', () => {
        // Small 1x1 pixel PNG base64 image
        const base64PngImage =
            'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
        // Small 1x1 pixel JPEG base64 image
        const base64JpgImage =
            'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFwAAEQEBAAAAAAAAAAAAAAAAAAECA//EABUBAQEAAAAAAAAAAAAAAAAAAAAC/9oACAEBAAA/AI==';

        describe('findBase64ImagesInString', () => {
            it('finds single base64 image', async () => {
                const assetScraper = await createScraper({});

                const content = `<img src="${base64PngImage}" />`;
                const matches = await assetScraper.findBase64ImagesInString(content);

                assert.equal(matches.length, 1);
                assert.equal(matches[0], base64PngImage);
            });

            it('finds multiple base64 images', async () => {
                const assetScraper = await createScraper({});

                const content = `<img src="${base64PngImage}" /> <img src="${base64JpgImage}" />`;
                const matches = await assetScraper.findBase64ImagesInString(content);

                assert.equal(matches.length, 2);
                assert.equal(matches[0], base64PngImage);
                assert.equal(matches[1], base64JpgImage);
            });

            it('finds base64 images in various HTML contexts', async () => {
                const assetScraper = await createScraper({});
                const content = `
                    <img src="${base64PngImage}" />
                    <div style="background-image: url(${base64JpgImage});">
                    <a href="${base64PngImage}">Link</a>
                `;
                const matches = await assetScraper.findBase64ImagesInString(content);

                assert.equal(matches.length, 3);
            });

            it('finds base64 images in Lexical content', async () => {
                const assetScraper = await createScraper({});
                const lexicalContent = JSON.stringify({
                    root: {children: [{type: 'image', src: base64PngImage}]}
                });
                const matches = await assetScraper.findBase64ImagesInString(lexicalContent);

                assert.equal(matches.length, 1);
                assert.equal(matches[0], base64PngImage);
            });

            it('does not match non-base64 URLs', async () => {
                const assetScraper = await createScraper({});
                const content = '<img src="https://example.com/image.jpg" />';
                const matches = await assetScraper.findBase64ImagesInString(content);

                assert.equal(matches.length, 0);
            });
        });

        describe('extractFileDataFromBase64', () => {
            it('extracts PNG data from base64 data URI', async () => {
                const assetScraper = await createScraper({});
                const fileData = await assetScraper.extractFileDataFromBase64(base64PngImage);

                assert.ok(fileData);
                assert.ok(fileData.fileBuffer);
                assert.ok(fileData.fileName.includes('base64-'));
                assert.ok(fileData.fileName.endsWith('.png'));
                assert.equal(fileData.fileMime, 'image/png');
                assert.equal(fileData.extension, '.png');
            });

            it('extracts JPEG data from base64 data URI', async () => {
                const assetScraper = await createScraper({});
                const fileData = await assetScraper.extractFileDataFromBase64(base64JpgImage);

                assert.ok(fileData);
                assert.ok(fileData.fileBuffer);
                assert.ok(fileData.fileName.includes('base64-'));
                assert.ok(fileData.fileName.endsWith('.jpg'));
                assert.equal(fileData.fileMime, 'image/jpeg');
                assert.equal(fileData.extension, '.jpg');
            });

            it('returns null for invalid base64 data', async () => {
                const assetScraper = await createScraper({});
                const fileData = await assetScraper.extractFileDataFromBase64('not-a-data-uri');

                assert.equal(fileData, null);
            });

            it('returns null for non-image data URIs', async () => {
                const assetScraper = await createScraper({});
                const fileData = await assetScraper.extractFileDataFromBase64(
                    'data:text/plain;base64,SGVsbG8gV29ybGQh'
                );

                assert.equal(fileData, null);
            });

            it('generates consistent filenames for same base64 data', async () => {
                const assetScraper = await createScraper({});
                const fileData1 = await assetScraper.extractFileDataFromBase64(base64PngImage);
                const fileData2 = await assetScraper.extractFileDataFromBase64(base64PngImage);

                assert.ok(fileData1);
                assert.ok(fileData2);
                assert.equal(fileData1.fileName, fileData2.fileName);
            });
        });

        describe('downloadExtractSaveBase64', () => {
            it('processes and saves base64 image', async () => {
                const assetScraper = await createScraper({});
                const content = `<img src="${base64PngImage}" />`;
                const result = await assetScraper.downloadExtractSaveBase64(base64PngImage, content);

                assert.ok(result.path.includes('/content/images/'));
                assert.ok(result.path.endsWith('.png'));
                assert.notEqual(result.content.indexOf(result.path), -1);
                assert.equal(result.content.indexOf(base64PngImage), -1);
            });

            it('uses cache for duplicate base64 images', async () => {
                const assetScraper = await createScraper({});
                const content1 = `<img src="${base64PngImage}" />`;
                const result1 = await assetScraper.downloadExtractSaveBase64(base64PngImage, content1);

                const content2 = `<img src="${base64PngImage}" />`;
                const result2 = await assetScraper.downloadExtractSaveBase64(base64PngImage, content2);

                assert.equal(result1.path, result2.path);
            });

            it('handles invalid base64 data gracefully', async () => {
                const assetScraper = await createScraper({});
                const invalidBase64 = 'data:image/png;invaliddata';
                const content = `<img src="${invalidBase64}" />`;
                const result = await assetScraper.downloadExtractSaveBase64(invalidBase64, content);

                assert.equal(result.path, invalidBase64); // Should return original data URI
                assert.equal(result.content, content); // Content should be unchanged
            });
        });

        describe('inlineContent with base64 images', () => {
            it('processes base64 images when processBase64Images is true', async () => {
                const assetScraper = await createScraper({processBase64Images: true});
                const content = `<img src="${base64PngImage}" />`;
                const result = await assetScraper.inlineContent(content);

                assert.notEqual(result.indexOf('__GHOST_URL__/content/images/'), -1);
                assert.equal(result.indexOf(base64PngImage), -1);
            });

            it('ignores base64 images when processBase64Images is false', async () => {
                const assetScraper = await createScraper({processBase64Images: false});
                const content = `<img src="${base64PngImage}" />`;
                const result = await assetScraper.inlineContent(content);

                assert.equal(result, content);
            });

            it('processes multiple base64 images in content', async () => {
                const assetScraper = await createScraper({processBase64Images: true});
                const content = `
                    <img src="${base64PngImage}" />
                    <img src="${base64JpgImage}" />
                `;
                const result = await assetScraper.inlineContent(content);

                assert.equal(result.match(/data:image/g), null);
                assert.equal(result.match(/__GHOST_URL__\/content\/images\//g)?.length, 2);
            });

            it('processes base64 images alongside regular URLs', async () => {
                const requestMock = mockImage('/regular.jpg');
                const assetScraper = await createScraper({processBase64Images: true});
                const content = `
                    <img src="${base64PngImage}" />
                    <img src="https://example.com/regular.jpg" />
                `;
                const result = await assetScraper.inlineContent(content);

                assert.ok(requestMock.isDone());
                assert.equal(result.match(/data:image/g), null); // No base64 images should remain
                assert.equal(result.match(/__GHOST_URL__\/content\/images\//g)?.length, 2); // Should have 2 local image paths
            });
        });
    });

    describe('findMatchesInString', () => {
        it('Handle complex URLs', async () => {
            const assetScraper = await createScraper();
            const matches = await assetScraper.findMatchesInString(
                '<img src="https://example.com/image/fetch/f_auto,q_auto:good,fl_progressive:steep/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Fpublic%2Fimages%2F62224b9e-abcd-1234-5678-abc1234efgh_4032x3024.heic" />'
            );

            assert.equal(matches.length, 1);
            assert.equal(
                matches[0],
                'https://example.com/image/fetch/f_auto,q_auto:good,fl_progressive:steep/https%3A%2F%2Fsubstack-post-media.s3.amazonaws.com%2Fpublic%2Fimages%2F62224b9e-abcd-1234-5678-abc1234efgh_4032x3024.heic'
            );
        });

        it('Handle more complex URLs', async () => {
            const assetScraper = await createScraper();
            const matches = await assetScraper.findMatchesInString(
                '<img src="https://example.com/image/fetch/h_600,c_limit,f_auto,q_auto:good,fl_progressive:steep/https%3A%2F%2Fbucketeer-abcd1234-1234-5678-9518-adb32be77984.s3.amazonaws.com%2Fpublic%2Fimages%2Fe4f4ffa1-abcd-efgh-1234-7bb7221fd38f_750x424.jpeg" />'
            );

            assert.equal(matches.length, 1);
            assert.equal(
                matches[0],
                'https://example.com/image/fetch/h_600,c_limit,f_auto,q_auto:good,fl_progressive:steep/https%3A%2F%2Fbucketeer-abcd1234-1234-5678-9518-adb32be77984.s3.amazonaws.com%2Fpublic%2Fimages%2Fe4f4ffa1-abcd-efgh-1234-7bb7221fd38f_750x424.jpeg'
            );
        });

        it('Handle quotes around URLs', async () => {
            const assetScraper = await createScraper();
            const matches = await assetScraper.findMatchesInString(
                'background: url(&quot;https://example.com/path/to/image-300x160.jpg&quot;);'
            );

            assert.equal(matches.length, 1);
            assert.equal(matches[0], 'https://example.com/path/to/image-300x160.jpg');
        });

        it('Handle srcset', async () => {
            const assetScraper = await createScraper();
            const matches = await assetScraper.findMatchesInString(
                '<img srcset="https://example.com/path/to/landscape-320w.jpg, https://example.com/path/to/landscape-480w.jpg 1.5x, https://example.com/path/to/landscape-640w.jpg 2x" src="https://example.com/path/to/landscape-640w.jpg" />'
            );

            assert.equal(matches.length, 4);
            assert.equal(matches[0], 'https://example.com/path/to/landscape-320w.jpg');
            assert.equal(matches[1], 'https://example.com/path/to/landscape-480w.jpg');
            assert.equal(matches[2], 'https://example.com/path/to/landscape-640w.jpg');
            assert.equal(matches[3], 'https://example.com/path/to/landscape-640w.jpg');
        });
    });

    describe('Error handling', () => {
        it('continues processing when single image fails with multiple images', async () => {
            const requestMock = nock('https://example.com')
                .get('/working-image.jpg')
                .reply(200, jpgImageBuffer)
                .get('/failing-image.jpg')
                .twice()
                .replyWithError('Network error: Connection timeout')
                .get('/another-working.jpg')
                .reply(200, jpgImageBuffer);

            const postObj = {
                html: '<img src="https://example.com/working-image.jpg" /><img src="https://example.com/failing-image.jpg" /><img src="https://example.com/another-working.jpg" />'
            };

            const assetScraper = await createScraper();
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.ok(postObj.html.includes('__GHOST_URL__/content/images/example-com/working-image.jpg'));
            assert.ok(postObj.html.includes('__GHOST_URL__/content/images/example-com/another-working.jpg'));
            assert.ok(postObj.html.includes('https://example.com/failing-image.jpg'));
            assert.equal(assetScraper.failedDownloads.length, 1);
            assert.equal(assetScraper.failedDownloads[0].url, 'https://example.com/failing-image.jpg');
            assert.ok(assetScraper.failedDownloads[0].error.includes('Failed to get remote media'));
            assert.ok(requestMock.isDone());
        });

        it('handles all images failing gracefully', async () => {
            const requestMock = nock('https://example.com')
                .get('/image1.jpg')
                .twice()
                .replyWithError('Network error')
                .get('/image2.jpg')
                .twice()
                .replyWithError('Network error')
                .get('/image3.jpg')
                .twice()
                .replyWithError('Network error');

            const postObj = {
                html: '<img src="https://example.com/image1.jpg" /><img src="https://example.com/image2.jpg" /><img src="https://example.com/image3.jpg" />'
            };

            const assetScraper = await createScraper();
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.ok(postObj.html.includes('https://example.com/image1.jpg'));
            assert.ok(postObj.html.includes('https://example.com/image2.jpg'));
            assert.ok(postObj.html.includes('https://example.com/image3.jpg'));
            assert.equal(assetScraper.failedDownloads.length, 3);
            assert.ok(requestMock.isDone());
        });

        it('handles mixed success and failure in Lexical content', async () => {
            const requestMock = nock('https://example.com')
                .get('/success.jpg')
                .reply(200, jpgImageBuffer)
                .get('/failure.jpg')
                .reply(500, 'Internal Server Error');

            const postObj = {
                id: 123,
                lexical:
                    '{"root":{"children":[{"type":"image","src":"https://example.com/success.jpg"},{"type":"image","src":"https://example.com/failure.jpg"}]}}'
            };

            const assetScraper = await createScraper();
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.ok(postObj.lexical.includes('__GHOST_URL__/content/images/example-com/success.jpg'));
            assert.ok(postObj.lexical.includes('https://example.com/failure.jpg'));
            assert.equal(assetScraper.failedDownloads.length, 1);
            assert.equal(assetScraper.failedDownloads[0].url, 'https://example.com/failure.jpg');
            assert.ok(requestMock.isDone());
        });

        it('handles feature image failure without affecting other properties', async () => {
            const requestMock = nock('https://example.com')
                .get('/feature.jpg')
                .twice()
                .replyWithError('Connection refused')
                .get('/content-image.jpg')
                .reply(200, jpgImageBuffer);

            const postObj = {
                feature_image: 'https://example.com/feature.jpg',
                html: '<img src="https://example.com/content-image.jpg" />'
            };

            const assetScraper = await createScraper();
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.equal(postObj.feature_image, 'https://example.com/feature.jpg');
            assert.ok(postObj.html.includes('__GHOST_URL__/content/images/example-com/content-image.jpg'));
            assert.equal(assetScraper.failedDownloads.length, 1);
            assert.equal(assetScraper.failedDownloads[0].url, 'https://example.com/feature.jpg');
            assert.ok(requestMock.isDone());
        });

        it('uses cache for previously failed downloads', async () => {
            const requestMock = nock('https://example.com')
                .get('/cached-fail.jpg')
                .twice()
                .replyWithError('First failure');

            const assetScraper = await createScraper();

            const postObj1 = {html: '<img src="https://example.com/cached-fail.jpg" />'};
            await assetScraper.inlinePostTagUserObject(postObj1);

            const postObj2 = {html: '<img src="https://example.com/cached-fail.jpg" />'};
            await assetScraper.inlinePostTagUserObject(postObj2);

            assert.equal(postObj1.html, '<img src="https://example.com/cached-fail.jpg" />');
            assert.equal(postObj2.html, '<img src="https://example.com/cached-fail.jpg" />');
            assert.equal(assetScraper.failedDownloads.length, 1);
            assert.ok(requestMock.isDone());
        });
    });

    describe('allowAllDomains mode', () => {
        it('scrapes URLs from any domain when allowAllDomains is true', async () => {
            const requestMock = nock('https://random-domain.com').get('/image.jpg').reply(200, jpgImageBuffer);

            const postObj = {
                html: '<img src="https://random-domain.com/image.jpg" />'
            };

            const assetScraper = await createScraper({allowAllDomains: true, domains: []});
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.ok(requestMock.isDone());
            assert.ok(postObj.html.includes('__GHOST_URL__/content/images/random-domain-com/image.jpg'));
        });

        it('scrapes URLs from multiple different domains', async () => {
            const requestMock = nock('https://domain-one.com').get('/image1.jpg').reply(200, jpgImageBuffer);
            const requestMock2 = nock('https://domain-two.org').get('/image2.jpg').reply(200, jpgImageBuffer);

            const postObj = {
                html: '<img src="https://domain-one.com/image1.jpg" /><img src="https://domain-two.org/image2.jpg" />'
            };

            const assetScraper = await createScraper({allowAllDomains: true, domains: []});
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.ok(requestMock.isDone());
            assert.ok(requestMock2.isDone());
            assert.ok(postObj.html.includes('__GHOST_URL__/content/images/domain-one-com/image1.jpg'));
            assert.ok(postObj.html.includes('__GHOST_URL__/content/images/domain-two-org/image2.jpg'));
        });

        it('blocks URLs from blockedDomains', async () => {
            const requestMock = nock('https://allowed-domain.com').get('/image.jpg').reply(200, jpgImageBuffer);

            const postObj = {
                html: '<img src="https://allowed-domain.com/image.jpg" /><img src="https://blocked-domain.com/blocked.jpg" />'
            };

            const assetScraper = await createScraper({
                allowAllDomains: true,
                blockedDomains: ['https://blocked-domain.com']
            });
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.ok(requestMock.isDone());
            assert.ok(postObj.html.includes('__GHOST_URL__/content/images/allowed-domain-com/image.jpg'));
            assert.ok(postObj.html.includes('https://blocked-domain.com/blocked.jpg')); // Blocked URL should remain unchanged
        });

        it('blocks multiple domains from blockedDomains', async () => {
            const requestMock = nock('https://good-domain.com').get('/image.jpg').reply(200, jpgImageBuffer);

            const postObj = {
                html: '<img src="https://good-domain.com/image.jpg" /><img src="https://blocked-one.com/a.jpg" /><img src="https://blocked-two.com/b.jpg" />'
            };

            const assetScraper = await createScraper({
                allowAllDomains: true,
                blockedDomains: ['https://blocked-one.com', 'https://blocked-two.com']
            });
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.ok(requestMock.isDone());
            assert.ok(postObj.html.includes('__GHOST_URL__/content/images/good-domain-com/image.jpg'));
            assert.ok(postObj.html.includes('https://blocked-one.com/a.jpg')); // Blocked
            assert.ok(postObj.html.includes('https://blocked-two.com/b.jpg')); // Blocked
        });

        it('uses exact domain matching (subdomains are not blocked)', async () => {
            const requestMock = nock('https://sub.blocked-domain.com').get('/image.jpg').reply(200, jpgImageBuffer);

            const postObj = {
                html: '<img src="https://sub.blocked-domain.com/image.jpg" />'
            };

            const assetScraper = await createScraper({
                allowAllDomains: true,
                blockedDomains: ['https://blocked-domain.com'] // Only exact match blocked
            });
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.ok(requestMock.isDone());
            // Subdomain should NOT be blocked
            assert.ok(postObj.html.includes('__GHOST_URL__/content/images/sub-blocked-domain-com/image.jpg'));
        });

        it('ignores domains option when allowAllDomains is true', async () => {
            const requestMock = nock('https://other-domain.com').get('/image.jpg').reply(200, jpgImageBuffer);

            const postObj = {
                html: '<img src="https://other-domain.com/image.jpg" />'
            };

            // domains is set but should be ignored when allowAllDomains is true
            const assetScraper = await createScraper({
                allowAllDomains: true,
                domains: ['https://example.com']
            });
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.ok(requestMock.isDone());
            assert.ok(postObj.html.includes('__GHOST_URL__/content/images/other-domain-com/image.jpg'));
        });

        it('defaults to false for allowAllDomains (backwards compatibility)', async () => {
            // When allowAllDomains is not specified, it should default to false
            // meaning only URLs from the domains list are scraped
            const postObj = {
                html: '<img src="https://random-domain.com/image.jpg" />'
            };

            const assetScraper = await createScraper({domains: ['https://example.com']});
            await assetScraper.inlinePostTagUserObject(postObj);

            // URL should remain unchanged since random-domain.com is not in domains list
            assert.ok(postObj.html.includes('https://random-domain.com/image.jpg'));
        });

        it('handles blockedDomains with paths (extracts hostname only)', async () => {
            const requestMock = nock('https://allowed.com').get('/image.jpg').reply(200, jpgImageBuffer);

            const postObj = {
                html: '<img src="https://allowed.com/image.jpg" /><img src="https://blocked.com/some/path/image.jpg" />'
            };

            // Blocklist URL has a path, but we should extract hostname for comparison
            const assetScraper = await createScraper({
                allowAllDomains: true,
                blockedDomains: ['https://blocked.com/different/path']
            });
            await assetScraper.inlinePostTagUserObject(postObj);

            assert.ok(requestMock.isDone());
            assert.ok(postObj.html.includes('__GHOST_URL__/content/images/allowed-com/image.jpg'));
            assert.ok(postObj.html.includes('https://blocked.com/some/path/image.jpg')); // Blocked by hostname
        });

        it('works with findMatchesInString directly', async () => {
            const assetScraper = await createScraper({
                allowAllDomains: true,
                blockedDomains: ['https://blocked.com']
            });

            const matches = await assetScraper.findMatchesInString(
                '<img src="https://allowed.com/a.jpg" /><img src="https://blocked.com/b.jpg" /><img src="https://another.org/c.jpg" />'
            );

            assert.equal(matches.length, 2);
            assert.ok(matches.includes('https://allowed.com/a.jpg'));
            assert.ok(matches.includes('https://another.org/c.jpg'));
            assert.ok(!matches.includes('https://blocked.com/b.jpg'));
        });

        it('uses default blocked domains list', async () => {
            const assetScraper = await createScraper({
                allowAllDomains: true
            });

            const matches = await assetScraper.findMatchesInString(
                '<img src="https://youtube.com/image.jpg" /><img src="https://www.youtube.com/image.jpg" /><img src="https://allowed.com/a.jpg" />'
            );

            assert.equal(matches.length, 1);
            assert.ok(matches.includes('https://allowed.com/a.jpg'));
            assert.ok(!matches.includes('https://youtube.com/image.jpg'));
            assert.ok(!matches.includes('https://www.youtube.com/image.jpg'));
        });

        it('supports RegExp patterns', async () => {
            const assetScraper = await createScraper({
                allowAllDomains: true,
                blockedDomains: [/^https:\/\/(www\.)?another\.com/]
            });

            const matches = await assetScraper.findMatchesInString(
                '<img src="https://another.com/image.jpg" /><img src="https://www.another.com/image.jpg" /><img src="https://allowed.com/a.jpg" />'
            );

            assert.equal(matches.length, 1);
            assert.ok(matches.includes('https://allowed.com/a.jpg'));
            assert.ok(!matches.includes('https://another.com/image.jpg'));
            assert.ok(!matches.includes('https://www.another.com/image.jpg'));
        });

        it('supports mix of strings and RegExp', async () => {
            const assetScraper = await createScraper({
                allowAllDomains: true,
                blockedDomains: [
                    'https://images.another.com', // plain string
                    /^https:\/\/(www\.)?service\.com/ // RegExp
                ]
            });

            const matches = await assetScraper.findMatchesInString(
                '<img src="https://images.another.com/photo.jpg" />' +
                    '<img src="https://www.service.com/thumb.jpg" />' +
                    '<img src="https://allowed.com/a.jpg" />'
            );

            assert.equal(matches.length, 1);
            assert.ok(matches.includes('https://allowed.com/a.jpg'));
        });
    });

    /**
     * [ ] Finds all images in listed object names (settings, post HTML, Lexical - don't support Mobiledoc)
     * [ ] Can add allowed domains=
     * [ ] Will skip if the file size is too big
     * [ ] Will follow redirects
     * [ ] Will skip blocked file types (e.g. .html)
     */

    describe('Ghost JSON file input', () => {
        const ghostJsonFixture = join(fixturesPath, 'ghost.json');

        it('Reads a Ghost export JSON file and populates context', async () => {
            const scraper = new AssetScraper(fileCache, {allowAllDomains: true}, ghostJsonFixture);
            await scraper.init();

            const runner = createDisplayRunner(task => scraper.processJson(task));
            // Only the task titles matter here
            scraper.downloadExtractSave = async (src, content) => ({path: src, content});
            await runner.run();

            const display = runner.getDisplay();
            for (const type of ['Post', 'Tag', 'Author']) {
                assert.ok(display.some(line => line.includes(`: ${type}: `)));
            }
            assert.ok(display.some(line => line.endsWith(': Site settings')));
        });

        it('Throws for invalid Ghost export structure', async () => {
            const invalidPath = join(tmpdir(), 'invalid-ghost.json');
            await writeFile(invalidPath, JSON.stringify({not: 'a ghost export'}));

            const scraper = new AssetScraper(fileCache, {allowAllDomains: true}, invalidPath);

            await assert.rejects(
                () => scraper.init(),
                (err: any) => {
                    assert.match(err.message, /Invalid Ghost export file/);
                    return true;
                }
            );

            rmSync(invalidPath);
        });

        it('Scrapes assets and writes updated JSON', async () => {
            // Mock all the image URLs from the fixture
            const scope = nock('https://example.com')
                .get('/images/photo-1.jpg')
                .reply(200, jpgImageBuffer)
                .get('/images/feature-1.jpg')
                .reply(200, jpgImageBuffer)
                .get('/images/og-1.jpg')
                .reply(200, jpgImageBuffer)
                .get('/images/inline-2.png')
                .reply(200, jpgImageBuffer)
                .get('/images/feature-2.jpg')
                .reply(200, jpgImageBuffer)
                .get('/images/twitter-2.jpg')
                .reply(200, jpgImageBuffer)
                .get('/images/lexical-image.jpg')
                .reply(200, jpgImageBuffer)
                .get('/images/alice-profile.jpg')
                .reply(200, jpgImageBuffer)
                .get('/images/alice-cover.jpg')
                .reply(200, jpgImageBuffer)
                .get('/images/bob-profile.jpg')
                .reply(200, jpgImageBuffer)
                .get('/images/news-tag.jpg')
                .reply(200, jpgImageBuffer)
                .get('/images/tech-og.jpg')
                .reply(200, jpgImageBuffer)
                .get('/images/site-logo.png')
                .reply(200, jpgImageBuffer)
                .get('/images/site-cover.jpg')
                .reply(200, jpgImageBuffer)
                .get('/images/site-icon.png')
                .reply(200, jpgImageBuffer);

            // Copy fixture to a temp file so we don't modify the original
            const outputPath = join(tmpdir(), `ghost-output-${Date.now()}.json`);
            await copyFile(ghostJsonFixture, outputPath);

            const scraper = new AssetScraper(fileCache, {allowAllDomains: true}, outputPath);
            await scraper.init();

            await runSubtasks(() => scraper.processJson());

            const writtenPath = await scraper.writeUpdatedJson();
            assert.equal(writtenPath, outputPath);

            // Read and verify the output
            const output = JSON.parse(await readFile(outputPath, 'utf-8'));
            const data = output.db[0].data;

            // Post 1 (HTML) should have local asset references
            assert.ok(data.posts[0].feature_image.includes('__GHOST_URL__/content/images/'));
            assert.ok(data.posts[0].html.includes('__GHOST_URL__/content/images/'));

            // Post 2 (HTML) should have local asset references
            assert.ok(data.posts[1].feature_image.includes('__GHOST_URL__/content/images/'));

            // Post 3 (Lexical) should have local asset references in lexical JSON
            assert.ok(data.posts[2].lexical.includes('__GHOST_URL__/content/images/'));
            assert.ok(!data.posts[2].lexical.includes('https://example.com'));

            // Users should have local asset references
            assert.ok(data.users[0].profile_image.includes('__GHOST_URL__/content/images/'));
            assert.ok(data.users[0].cover_image.includes('__GHOST_URL__/content/images/'));

            // Tags should have local asset references
            assert.ok(data.tags[0].feature_image.includes('__GHOST_URL__/content/images/'));

            // Settings should have local asset references
            const logoSetting = data.settings.find((s: any) => s.key === 'logo');
            assert.ok(logoSetting.value.includes('__GHOST_URL__/content/images/'));

            // Meta is preserved
            assert.equal(output.db[0].meta.version, '2.0.0');

            // Non-image settings are unchanged
            const titleSetting = data.settings.find((s: any) => s.key === 'title');
            assert.equal(titleSetting.value, 'My Ghost Site');

            assert.ok(scope.isDone());

            rmSync(outputPath);
        });

        it('writeUpdatedJson writes to a custom output path', async () => {
            const ts = Date.now();
            const outputPath = join(tmpdir(), `ghost-custom-${ts}.json`);
            const inputPath = join(tmpdir(), `ghost-input-${ts}.json`);
            await copyFile(ghostJsonFixture, inputPath);

            const scraper = new AssetScraper(fileCache, {allowAllDomains: true}, inputPath);
            await scraper.init();

            const writtenPath = await scraper.writeUpdatedJson(outputPath);
            assert.equal(writtenPath, outputPath);

            const output = JSON.parse(await readFile(outputPath, 'utf-8'));
            assert.ok(output.db[0].data.posts.length > 0);

            rmSync(outputPath);
            rmSync(inputPath);
        });

        it('Scrapes assets from flat format Ghost JSON (no db wrapper)', async () => {
            const ghostFlatFixture = join(fixturesPath, 'ghost-flat.json');
            const scope = nock('https://example.com')
                .get('/images/flat-post.jpg')
                .reply(200, jpgImageBuffer)
                .get('/images/flat-feature.jpg')
                .reply(200, jpgImageBuffer)
                .get('/images/flat-logo.png')
                .reply(200, jpgImageBuffer);

            const outputPath = join(tmpdir(), `ghost-flat-output-${Date.now()}.json`);
            await copyFile(ghostFlatFixture, outputPath);

            const scraper = new AssetScraper(fileCache, {allowAllDomains: true}, outputPath);
            await scraper.init();

            await runSubtasks(() => scraper.processJson());

            const writtenPath = await scraper.writeUpdatedJson();
            assert.equal(writtenPath, outputPath);

            const output = JSON.parse(await readFile(outputPath, 'utf-8'));

            // Should preserve flat format (no db wrapper)
            assert.ok(!output.db);
            assert.ok(output.data);
            assert.ok(output.meta);
            assert.equal(output.meta.version, '2.0.0');

            // Posts should have local asset references
            assert.ok(output.data.posts[0].feature_image.includes('__GHOST_URL__/content/images/'));
            assert.ok(output.data.posts[0].html.includes('__GHOST_URL__/content/images/'));

            // Settings should have local asset references
            const logoSetting = output.data.settings.find((s: any) => s.key === 'logo');
            assert.ok(logoSetting.value.includes('__GHOST_URL__/content/images/'));

            assert.ok(scope.isDone());
            rmSync(outputPath);
        });

        it('writeUpdatedJson throws without a JSON file source', async () => {
            const scraper = await createScraper({}, {posts: []});

            await assert.rejects(
                () => scraper.writeUpdatedJson(),
                (err: any) => {
                    assert.match(err.message, /No output path specified/);
                    return true;
                }
            );
        });
    });

    describe('processAssets', () => {
        it('Processes content and image fields via get/set', async () => {
            mockImage('/image.jpg');
            mockImage('/feature.jpg');

            const scraper = await createScraper();

            const fields: Record<string, any> = {
                html: '<img src="https://example.com/image.jpg">',
                feature_image: 'https://example.com/feature.jpg',
                og_image: null,
                lexical: null,
                codeinjection_head: null,
                codeinjection_foot: null
            };

            const post = {
                get(field: string) {
                    if (!(field in fields)) {
                        throw new Error(`Unknown field: ${field}`);
                    }
                    return fields[field];
                },
                set(field: string, value: any) {
                    fields[field] = value;
                }
            };

            await scraper.processAssets(post);

            assert.ok(fields.html.includes('__GHOST_URL__/content/images/'));
            assert.ok(!fields.html.includes('https://example.com/image.jpg'));
            assert.ok(fields.feature_image.includes('__GHOST_URL__/content/images/'));
            assert.ok(!fields.feature_image.includes('https://example.com/feature.jpg'));
        });

        it('Skips fields not in post schema', async () => {
            const scraper = await createScraper();

            const fields: Record<string, any> = {
                html: null
            };

            const post = {
                get(field: string) {
                    if (field in fields) {
                        return fields[field];
                    }
                    throw new Error(`Unknown field: ${field}`);
                },
                set(field: string, value: any) {
                    fields[field] = value;
                }
            };

            await scraper.processAssets(post);

            assert.equal(fields.html, null);
        });

        it('Skips null and empty content fields', async () => {
            const scraper = await createScraper();

            const fields: Record<string, any> = {
                html: null,
                lexical: null,
                feature_image: null,
                codeinjection_head: null,
                codeinjection_foot: null
            };

            const post = {
                get(field: string) {
                    if (field in fields) {
                        return fields[field];
                    }
                    throw new Error(`Unknown field: ${field}`);
                },
                set(field: string, value: any) {
                    fields[field] = value;
                }
            };

            await scraper.processAssets(post);

            assert.equal(fields.html, null);
            assert.equal(fields.feature_image, null);
        });
    });

    describe('processContext', () => {
        const createEntity = (data: Record<string, any>) => ({
            ghostId: 'abc123',
            data,
            saved: 0,
            get(field: string) {
                if (!(field in data)) {
                    throw new Error(`Unknown field: ${field}`);
                }
                return data[field];
            },
            set(field: string, value: any) {
                data[field] = value;
            },
            save() {
                this.saved += 1;
            }
        });

        type Entity = ReturnType<typeof createEntity>;

        const createContext = ({
            posts = [],
            tags = [],
            authors = []
        }: {
            posts?: Entity[];
            tags?: Entity[];
            authors?: Entity[];
        }) => {
            const stream = (entities: Entity[]) =>
                async function* () {
                    yield* entities;
                };
            const count = (entities: Entity[]) => ({get: () => ({count: entities.length})});
            return {
                db: {
                    stmts: {countPosts: count(posts), countUsedTags: count(tags), countUsedAuthors: count(authors)}
                },
                streamPosts: stream(posts),
                streamTags: stream(tags),
                streamAuthors: stream(authors)
            };
        };

        const createContextRunner = (scraper: AssetScraper, context: ReturnType<typeof createContext>) =>
            createDisplayRunner(task => scraper.processContext(context, task));

        const runContext = (scraper: AssetScraper, context: ReturnType<typeof createContext>) =>
            runSubtasks(() => scraper.processContext(context));

        const wait = (ms: number) =>
            new Promise(resolve => {
                setTimeout(resolve, ms);
            });

        const img = (path: string) => `<img src="https://example.com${path}">`;

        it('lists active downloads under each post, and removes them once it is saved', async () => {
            const scraper = await createScraper({concurrency: 2});
            for (const path of ['/1.jpg', '/2.jpg', '/3.jpg', '/feature.jpg']) {
                nock('https://example.com').get(path).delay(50).reply(200, jpgImageBuffer);
            }
            const lorem = createEntity({
                title: 'Lorem\n Ipsum',
                slug: 'lorem-ipsum',
                html: img('/1.jpg') + img('/2.jpg') + img('/3.jpg') + img('/1.jpg')
            });
            const dolor = createEntity({
                title: 'Dolor',
                slug: 'dolor',
                feature_image: 'https://example.com/feature.jpg'
            });
            const runner = createContextRunner(scraper, createContext({posts: [lorem, dolor]}));

            const running = runner.run();
            await wait(25);
            assert.deepEqual(runner.getDisplay(), [
                '→ 2 posts',
                '› 1/2: Post: Lorem Ipsum - lorem-ipsum',
                '  › 1/3: https://example.com/1.jpg',
                '  › 2/3: https://example.com/2.jpg',
                '› 2/2: Post: Dolor - dolor',
                '0 of 2 completed'
            ]);
            await running;

            assert.deepEqual(runner.getDisplay(), [
                '→ 2 posts',
                '✓ 1/2: Post: Lorem Ipsum - lorem-ipsum',
                '✓ 2/2: Post: Dolor - dolor'
            ]);
            assert.equal(
                lorem.data.html,
                ['1', '2', '3', '1']
                    .map(name => `<img src="__GHOST_URL__/content/images/example-com/${name}.jpg">`)
                    .join('')
            );
            assert.equal(dolor.data.feature_image, '__GHOST_URL__/content/images/example-com/feature.jpg');
            assert.deepEqual([lorem.saved, dolor.saved], [1, 1]);
        });

        describe('in a queue', () => {
            /** Run through a queue, noting the most entities and downloads shown as active at once. */
            const runQueue = async (scraper: AssetScraper, context: ReturnType<typeof createContext>) => {
                const events: string[] = [];
                const active = [0, 0, 0];
                const most = [0, 0, 0];
                const note = (event: string, change: number) => (info: {title: string; depth: number}) => {
                    active[info.depth] += change;
                    most[info.depth] = Math.max(most[info.depth], active[info.depth]);
                    events.push(`${event} ${info.title}`);
                };
                const queue = new Queue({
                    concurrency: 1,
                    exitOnError: true,
                    renderer: {
                        onTaskStart: note('start', 1),
                        onTaskComplete: note('done', -1),
                        onTaskError: note('failed', -1),
                        onTaskSkip: note('skip', 0),
                        onQueueEnd() {}
                    }
                });
                const {errors} = await queue.run([
                    {title: 'Assets', task: async () => scraper.processContext(context)}
                ]);
                return {events, most, errors: errors.map(({title, error}) => `${title}: ${error.message}`)};
            };

            const respond = (scraper: AssetScraper, requested: string[], failOn = '') => {
                scraper.getRemoteMedia = async url => {
                    const {pathname} = new URL(url);
                    requested.push(pathname);
                    await wait(pathname === '/slow.jpg' ? 40 : 10);
                    if (pathname === failOn) {
                        scraper.storeMediaLocally = async () => {
                            throw new Error('Disk full');
                        };
                    }
                    return {body: jpgImageBuffer, headers: {'content-type': 'image/jpeg'}, statusCode: 200};
                };
            };

            it('downloads one post before the next, only shows active downloads, and keeps groups apart', async () => {
                const scraper = await createScraper({concurrency: 3});
                const requested: string[] = [];
                respond(scraper, requested);
                const paths = [
                    ['/a1.jpg', '/a2.jpg', '/a3.jpg', '/a4.jpg', '/a5.jpg', '/a6.jpg', '/a7.jpg'],
                    ['/b1.jpg', '/b2.jpg', '/b3.jpg', '/a7.jpg', '/slow.jpg'],
                    ['/c1.jpg']
                ];
                const posts = paths.map((names, index) =>
                    createEntity({title: 'Same title', slug: String(index), html: names.map(img).join('')})
                );
                const tags = [createEntity({name: 'News', feature_image: 'https://example.com/tag.jpg'})];

                const {events, most, errors} = await runQueue(scraper, createContext({posts, tags}));

                assert.deepEqual(errors, []);
                assert.deepEqual(requested, [...new Set(paths.flat()), '/tag.jpg']);
                assert.ok(most[1] <= 3);
                assert.ok(events.indexOf('start 4/4: Tag: News') > events.indexOf('done 2/4: Post: Same title - 1'));
                assert.ok([...posts, ...tags].every(({saved}) => saved === 1));
                assert.ok(posts.every(({data}) => !data.html.includes('https:')));
            });

            it('starts nothing new after a storage, reading or saving error, and finishes active work', async () => {
                for (const failure of ['store', 'read', 'save']) {
                    const scraper = await createScraper({concurrency: 2, strictErrors: true});
                    const requested: string[] = [];
                    respond(scraper, requested, failure === 'store' ? '/1.jpg' : '');
                    const posts = Array.from({length: 6}, (_, index) =>
                        createEntity({slug: `post-${index + 1}`, html: img(`/${index + 1}.jpg`) + img('/x.jpg')})
                    );
                    const context = createContext({posts});
                    if (failure === 'read') {
                        context.streamPosts = async function* () {
                            yield posts[0];
                            throw new Error('Failed to read');
                        };
                    } else if (failure === 'save') {
                        posts[0].save = () => {
                            throw new Error('Failed to save');
                        };
                    }

                    const {events, errors} = await runQueue(scraper, context);

                    assert.ok(errors.length > 0, failure);
                    assert.match(errors[0], failure === 'store' ? /Disk full/ : new RegExp(`Failed to ${failure}`));
                    assert.ok(!requested.includes('/6.jpg'), failure);
                    assert.ok(!events.some(event => event.includes('post-6')), failure);
                    assert.ok(posts.every(({saved}) => saved === 0));
                }
            });

            it('shows how many assets failed, and skips items left unsaved by an error elsewhere', async () => {
                const scraper = await createScraper({concurrency: 2});
                nock('https://example.com').get('/missing.jpg').reply(404);
                const posts = [createEntity({slug: 'post', html: img('/missing.jpg')})];
                const {events} = await runQueue(scraper, createContext({posts}));
                assert.ok(events.includes('done 1/1: Post: post (1 failed)'));

                const failing = await createScraper({concurrency: 2, strictErrors: true});
                const others = [
                    createEntity({slug: 'bad', html: img('/bad.jpg')}),
                    createEntity({slug: 'other', html: img('/slow.jpg')})
                ];
                failing.storeMediaLocally = (store => async (src, data) => {
                    if (src.endsWith('/bad.jpg')) {
                        throw new Error('Disk full');
                    }
                    return store(src, data);
                })(failing.storeMediaLocally.bind(failing));
                failing.getRemoteMedia = async url => {
                    await wait(url.endsWith('/slow.jpg') ? 40 : 5);
                    return {body: jpgImageBuffer, headers: {'content-type': 'image/jpeg'}, statusCode: 200};
                };
                const result = await runQueue(failing, createContext({posts: others}));
                assert.ok(result.events.includes('failed 1/2: Post: bad'));
                assert.ok(result.events.includes('skip 2/2: Post: other'));
                assert.equal(others[1].saved, 0);
            });

            it('only lists assets when finding them', async () => {
                const scraper = await createScraper({findOnlyMode: true});
                const post = createEntity({html: img('/1.jpg')});
                await runQueue(scraper, createContext({posts: [post]}));
                assert.deepEqual(scraper.foundItems, ['https://example.com/1.jpg']);
                assert.equal(post.saved, 0);
            });
        });

        it('labels tasks by title, name, slug or Ghost ID', async () => {
            const scraper = await createScraper();
            const posts = [{title: 'A title'}, {name: 'A name'}, {slug: 'a-slug'}, {}].map(createEntity);
            const runner = createContextRunner(scraper, createContext({posts}));

            await runner.run();

            assert.deepEqual(runner.getDisplay(), [
                '→ 4 posts',
                '✓ 1/4: Post: A title',
                '✓ 2/4: Post: A name',
                '✓ 3/4: Post: a-slug',
                '✓ 4/4: Post: abc123'
            ]);
        });

        it('lists only active entities when there are many, with a count of each type', async () => {
            const scraper = await createScraper({concurrency: 2});
            nock('https://example.com').get('/29.jpg').delay(50).reply(200, jpgImageBuffer);
            nock('https://example.com').get('/30.jpg').delay(50).reply(200, jpgImageBuffer);
            const posts = Array.from({length: 30}, (_, index) =>
                createEntity({slug: `post-${index + 1}`, html: index < 28 ? '' : img(`/${index + 1}.jpg`)})
            );
            const tags = [createEntity({name: 'News', slug: 'news'})];
            const runner = createContextRunner(scraper, createContext({posts, tags}));

            const running = runner.run();
            await new Promise<void>(resolve => {
                const getRemoteMedia = scraper.getRemoteMedia.bind(scraper);
                let started = 0;
                scraper.getRemoteMedia = url => {
                    started += 1;
                    if (started === 2) {
                        resolve();
                    }
                    return getRemoteMedia(url);
                };
            });
            await wait(5);
            assert.deepEqual(runner.getDisplay(), [
                '→ 30 posts, 1 tag',
                '› 29/31: Post: post-29',
                '  › 1/1: https://example.com/29.jpg',
                '› 30/31: Post: post-30',
                '  › 1/1: https://example.com/30.jpg',
                '28 of 31 completed'
            ]);
            await running;

            assert.deepEqual(runner.getDisplay(), ['→ 30 posts, 1 tag']);
            assert.ok([...posts, ...tags].every(({saved}) => saved === 1));
        });

        it('shares the concurrency limit between posts, and downloads a shared asset once', async () => {
            const scraper = await createScraper({concurrency: 3});
            let active = 0;
            let maxActive = 0;
            const requested: string[] = [];
            const getRemoteMedia = scraper.getRemoteMedia.bind(scraper);
            scraper.getRemoteMedia = async url => {
                requested.push(url);
                maxActive = Math.max(maxActive, ++active);
                try {
                    return await getRemoteMedia(url);
                } finally {
                    active -= 1;
                }
            };
            const names = ['1', '2', '3', '4', '5'];
            for (const path of ['/shared.jpg', ...names.flatMap(name => [`/${name}a.jpg`, `/${name}b.jpg`])]) {
                nock('https://example.com').get(path).delay(20).reply(200, jpgImageBuffer);
            }
            const posts = names.map(name =>
                createEntity({slug: name, html: img('/shared.jpg') + img(`/${name}a.jpg`) + img(`/${name}b.jpg`)})
            );

            await runContext(scraper, createContext({posts}));

            assert.equal(maxActive, 3);
            assert.equal(requested.length, 11);
            assert.equal(new Set(requested).size, 11);
            for (const post of posts) {
                assert.doesNotMatch(post.data.html, /https:/);
            }
            assert.deepEqual(scraper.failedDownloads, []);
        });

        it('downloads all of the assets in one post before those in the next, without leaving slots unused', async () => {
            const scraper = await createScraper({concurrency: 3});
            const requested: string[] = [];
            scraper.getRemoteMedia = async url => {
                requested.push(new URL(url).pathname);
                await wait(10);
                return {body: jpgImageBuffer, headers: {'content-type': 'image/jpeg'}, statusCode: 200};
            };
            const paths = [
                ['/a1.jpg', '/a2.jpg', '/a3.jpg', '/a4.jpg', '/a5.jpg', '/a6.jpg', '/a7.jpg'],
                ['/b1.jpg', '/b2.jpg', '/b3.jpg', '/b4.jpg'],
                ['/c1.jpg']
            ];
            const posts = paths.map(names => createEntity({html: names.map(img).join('')}));

            const running = runContext(scraper, createContext({posts}));
            await wait(5);
            assert.deepEqual(requested, ['/a1.jpg', '/a2.jpg', '/a3.jpg']);
            await running;

            assert.deepEqual(requested, paths.flat());
        });

        it('finishes all posts before starting tags, then authors', async () => {
            const scraper = await createScraper();
            nock('https://example.com').get('/slow.jpg').delay(50).reply(200, jpgImageBuffer);
            const order: string[] = [];
            const create = (name: string, data: Record<string, any>) => {
                const entity = createEntity({name, ...data});
                entity.save = () => order.push(name);
                const {get} = entity;
                entity.get = field => {
                    if (order.at(-1) !== `read ${name}`) {
                        order.push(`read ${name}`);
                    }
                    return get(field);
                };
                return entity;
            };
            const runner = createContextRunner(
                scraper,
                createContext({
                    posts: [create('post', {html: img('/slow.jpg')})],
                    tags: [create('tag', {})],
                    authors: [create('author', {})]
                })
            );

            await runner.run();

            assert.deepEqual(order, ['read post', 'post', 'read tag', 'tag', 'read author', 'author']);
            assert.deepEqual(runner.getDisplay(), [
                '→ 1 post, 1 tag, 1 author',
                '✓ 1/3: Post: post',
                '✓ 2/3: Tag: tag',
                '✓ 3/3: Author: author'
            ]);
        });

        it('counts failed downloads on the post, leaves their URLs, and does not retry them', async () => {
            const scraper = await createScraper();
            nock('https://example.com').get('/missing.jpg').reply(404, 'missing');
            mockImage('/image.jpg');
            const html = img('/missing.jpg') + img('/image.jpg');

            for (let run = 0; run < 2; run++) {
                const post = createEntity({html});
                const runner = createContextRunner(scraper, createContext({posts: [post]}));
                await runner.run();
                assert.deepEqual(runner.getDisplay(), ['→ 1 post', '✓ 1/1: Post: abc123 (1 failed)']);
                assert.equal(
                    post.data.html,
                    `${img('/missing.jpg')}<img src="__GHOST_URL__/content/images/example-com/image.jpg">`
                );
            }
            assert.deepEqual(
                scraper.failedDownloads.map(({url}) => url),
                ['https://example.com/missing.jpg']
            );
        });

        it('replaces URLs correctly when one URL is the start of another', async () => {
            const scraper = await createScraper();
            mockImage('/photo.jpg');
            mockImage('/photo.jpg?w=300');
            const post = createEntity({
                html: '<a href="https://example.com/photo.jpg"><img src="https://example.com/photo.jpg?w=300"></a>'
            });

            await runContext(scraper, createContext({posts: [post]}));

            assert.equal(
                post.data.html,
                '<a href="__GHOST_URL__/content/images/example-com/photo.jpg"><img src="__GHOST_URL__/content/images/example-com/photo-w-300.jpg"></a>'
            );
        });

        it('stops on a storage error, but only after active downloads finish', async () => {
            const scraper = await createScraper({strictErrors: true, concurrency: 2});
            const writes: string[] = [];
            fileCache.writeContentFile = async (_data: Buffer, {filename, outputPath}: any) => {
                if (filename.includes('broken')) {
                    throw new Error('disk full');
                }
                await wait(100);
                writes.push(filename);
                return outputPath;
            };
            mockImage('/slow.jpg');
            mockImage('/broken.jpg');
            const unused = mockImage('/unused.jpg');
            const posts = ['/slow.jpg', '/broken.jpg', '/unused.jpg'].map(path => createEntity({html: img(path)}));

            try {
                await assert.rejects(runContext(scraper, createContext({posts})), /disk full/);
                assert.deepEqual(writes, ['example-com/slow.jpg']);
                scraper.close();
                await wait(20);
                assert.equal(unused.isDone(), false);
                assert.deepEqual(
                    posts.map(({saved}) => saved),
                    [0, 0, 0]
                );
            } finally {
                nock.cleanAll();
            }
        });

        it('stops when a post cannot be saved', async () => {
            const scraper = await createScraper({concurrency: 1});
            const posts = [createEntity({}), createEntity({})];
            posts[0].save = () => {
                throw new Error('database locked');
            };

            await assert.rejects(runContext(scraper, createContext({posts})), /database locked/);
            assert.equal(posts[1].saved, 0);
        });

        it('does not write to the same file at the same time', async () => {
            const scraper = await createScraper({
                processBase64Images: true,
                domains: ['http://example.com', 'https://example.com']
            });
            let writing = 0;
            let writes = 0;
            fileCache.writeContentFile = async (_data: Buffer, {outputPath}: any) => {
                writing += 1;
                assert.equal(writing, 1);
                await wait(20);
                writing -= 1;
                writes += 1;
                return outputPath;
            };
            nock('http://example.com').get('/image.jpg').reply(200, jpgImageBuffer);
            mockImage('/image.jpg');
            const remote = createEntity({html: `<img src="http://example.com/image.jpg">${img('/image.jpg')}`});
            await runContext(scraper, createContext({posts: [remote]}));
            assert.equal(writes, 2);

            const embedded = `<img src="data:image/jpeg;base64,${jpgImageBuffer.toString('base64')}">`;
            const posts = [createEntity({html: embedded}), createEntity({html: embedded})];
            await runContext(scraper, createContext({posts}));
            assert.equal(writes, 3);
            for (const {data} of [remote, ...posts]) {
                assert.doesNotMatch(data.html, /https?:|data:/);
            }
            assert.deepEqual(scraper.failedDownloads, []);
        });

        it('lists assets once without downloading or saving in `findOnlyMode`', async () => {
            const scraper = await createScraper({findOnlyMode: true});
            scraper.getRemoteMedia = () => assert.fail('Should not download');
            const html = img('/image.jpg') + img('/image.jpg');
            const posts = [
                createEntity({html, feature_image: 'https://example.com/feature.jpg'}),
                createEntity({html})
            ];

            await runContext(scraper, createContext({posts}));

            assert.deepEqual(scraper.foundItems, ['https://example.com/image.jpg', 'https://example.com/feature.jpg']);
            assert.deepEqual(
                posts.map(({data, saved}) => [data.html, saved]),
                [
                    [html, 0],
                    [html, 0]
                ]
            );
        });

        it('rejects an invalid concurrency', async () => {
            for (const concurrency of [0, 1.5, NaN]) {
                await assert.rejects(createScraper({concurrency}), /`concurrency` must be a positive integer/);
            }
        });
    });
});

it('closes its asset cache idempotently', async () => {
    const fileCache = new fsUtils.FileCache('assetscraper-close', {tmpPath});
    const scraper = new AssetScraper(fileCache, {allowAllDomains: true});
    try {
        await scraper.init();
        scraper.close();
        scraper.close();
        await assert.rejects(
            scraper.downloadExtractSave('https://example.com/closed.jpg', ''),
            /closed|open|finalized/i
        );
    } finally {
        scraper.close();
        await fileCache.emptyCurrentCacheDir();
    }
});

it('can report failures without retaining an unbounded download history', async () => {
    const fileCache = new fsUtils.FileCache('bounded-assets', {tmpPath});
    const failures: unknown[] = [];
    const scraper = new AssetScraper(fileCache, {
        allowAllDomains: true,
        retainFailures: false,
        onFailure: failure => failures.push(failure)
    });
    try {
        await scraper.init();
        nock('https://example.com').get('/missing').reply(404, 'missing');
        await scraper.downloadExtractSave('https://example.com/missing', 'https://example.com/missing');
        assert.equal(failures.length, 1);
        assert.equal(scraper.failedDownloads.length, 0);
    } finally {
        scraper.close();
        scraper.close();
        await fileCache.emptyCurrentCacheDir();
    }
});

it('can propagate local storage errors while keeping download failures optional', async () => {
    const fileCache = new fsUtils.FileCache('strict-assets', {tmpPath});
    fileCache.writeContentFile = async () => {
        throw new Error('disk full');
    };
    const scraper = new AssetScraper(fileCache, {allowAllDomains: true, strictErrors: true, retainFailures: false});
    try {
        await scraper.init();
        const bytes = await readFile(join(fixturesPath, 'image.jpg'));
        nock('https://example.com').get('/storage.jpg').reply(200, bytes);
        await assert.rejects(
            scraper.downloadExtractSave('https://example.com/storage.jpg', 'https://example.com/storage.jpg'),
            /disk full/
        );
        nock('https://example.com').get('/optional.jpg').reply(404, 'missing');
        const result = await scraper.downloadExtractSave(
            'https://example.com/optional.jpg',
            'https://example.com/optional.jpg'
        );
        assert.equal(result.path, 'https://example.com/optional.jpg');
    } finally {
        scraper.close();
        await fileCache.emptyCurrentCacheDir();
    }
});
