import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {describe, it} from 'node:test';
import processorModule from '../lib/processor.js';

// The fixtures and option shapes here are deliberately loose WordPress data.
const processor: any = processorModule;

// Import our fixtures
const require = createRequire(new URL('../../src/test/', import.meta.url));
const singlePostFixture = require('./fixtures/single-post.json');
const singleUserfixture = require('./fixtures/single-user.json');
const multipleUsersfixture = require('./fixtures/multiple-users.json');
const singlePagefixture = require('./fixtures/single-page.json');
const singleCptPostfixture = require('./fixtures/single-cpt-post.json');
const singlePostWithDuplicateImagesfixture = require('./fixtures/single-post-with-duplicate-images.json');
const singlePostWithHtmlInTitlefixture = require('./fixtures/single-post-with-html-in-title.json');
const singlePostNoAuthorFixture = require('./fixtures/single-post-no-author.json');
const coAuthorsPostFixture = require('./fixtures/co-authors-post.json');
const singleCoAuthorPostFixture = require('./fixtures/single-coauthor-post.json');

describe('Process WordPress REST API JSON', function () {
    it('Can convert a single post', async function () {
        const users: any[] = [];
        const options = {tags: true, addTag: null, featureImage: 'featuredmedia', url: 'https://mysite.com/bloob'};
        const post = await processor.processPost(singlePostFixture, users, options);

        assert.ok(typeof post === 'object' && post !== null);
        assert.ok('url' in post);
        assert.ok('data' in post);

        assert.equal(post.url, 'https://mysite.com/bloob/2020/09/05/my-awesome-post-with-a-canonical');

        const data = post.data;
        assert.ok(typeof data === 'object' && data !== null);

        assert.equal(data.created_at, '2019-11-07T15:36:54');
        assert.equal(data.published_at, '2019-11-07T15:36:54');
        assert.equal(data.updated_at, '2019-11-07T15:37:03');
        assert.equal(data.slug, 'my-awesome-post');
        assert.equal(data.title, 'My Awesome Post');

        assert.equal(data.feature_image, 'https://mysite.com/wp-content/uploads/2019/11/BOOP.jpg');
        assert.equal(data.feature_image_alt, 'Boopity');
        assert.equal(data.feature_image_caption, 'This is Boopity');

        assert.equal(data.tags.length, 6);
        assert.equal(data.tags[5].data.name, '#wp');
    });

    it('Can convert a single user', function () {
        const user = processor.processAuthor(singleUserfixture);

        assert.ok(typeof user === 'object' && user !== null);
        assert.ok('url' in user);
        assert.ok('data' in user);

        assert.equal(user.url, 'https://mysite.com/author/example');

        const data = user.data;
        assert.ok(typeof data === 'object' && data !== null);

        assert.equal(data.id, 29);
        assert.equal(data.slug, 'example');
        assert.equal(data.name, 'Example User');
        assert.equal(data.bio, 'Lorem ipsum small bio. And emoji 🤓 on the second line.');
        assert.equal(
            data.profile_image,
            'https://secure.gravatar.com/avatar/205e460b479e2e5b48aec07710c08d50?s=500&d=blank&r=g'
        );
        assert.equal(data.website, 'https://example.com');
    });

    it('Will not add invalid user website URL', function () {
        const user = processor.processAuthor({
            id: 29,
            name: 'Example User',
            url: 'https://#'
        });

        assert.ok(typeof user === 'object' && user !== null);
        assert.ok('id' in user.data);
        assert.ok('name' in user.data);
        assert.ok(!('website' in user.data));
    });

    it('Will scale user avatars', function () {
        const user = processor.processAuthor({
            id: 29,
            name: 'Example User',
            avatar_urls: {
                24: 'https://secure.gravatar.com/avatar/cb8419c1d471d55fbca0d63d1fb2b6ac?s=24&d=wp_user_avatar&r=g',
                48: 'https://secure.gravatar.com/avatar/cb8419c1d471d55fbca0d63d1fb2b6ac?s=48&d=wp_user_avatar&r=g',
                96: 'https://secure.gravatar.com/avatar/cb8419c1d471d55fbca0d63d1fb2b6ac?s=96&d=wp_user_avatar&r=g'
            }
        });

        assert.equal(
            user.data.profile_image,
            'https://secure.gravatar.com/avatar/cb8419c1d471d55fbca0d63d1fb2b6ac?s=500&d=blank&r=g'
        );
    });

    it('Can convert a multiple users', function () {
        const users = processor.processAuthors(multipleUsersfixture);

        assert.equal(users.length, 2);

        // Converting multiple users uses the same fns as a single user, so let's
        // just test that the second users data is correct for this
        const user = users[1];

        assert.ok(typeof user === 'object' && user !== null);
        assert.ok('url' in user);
        assert.ok('data' in user);

        assert.equal(user.url, 'https://mysite.com/author/another-user');

        const data = user.data;
        assert.ok(typeof data === 'object' && data !== null);

        assert.equal(data.id, 30);
        assert.equal(data.slug, 'another-user');
        assert.equal(data.name, 'Another User');
        assert.equal(data.bio, 'A different user bio');
        assert.equal(
            data.profile_image,
            'https://secure.gravatar.com/avatar/205e460b479e2e5b48aec07710c08d50?s=500&d=blank&r=g'
        );
        assert.equal(data.website, 'https://anothersite.com');
    });

    it('Can convert a single page', async function () {
        const users = null;
        const options = {tags: true, addTag: null, featureImage: 'featuredmedia', url: 'https://mysite.com'};
        const page = await processor.processPost(singlePagefixture, users, options);

        assert.ok(typeof page === 'object' && page !== null);
        assert.ok('url' in page);
        assert.ok('data' in page);

        assert.equal(page.url, 'https://mysite.com/sample-page');

        const data = page.data;
        assert.ok(typeof data === 'object' && data !== null);
        assert.equal(data.type, 'page');

        assert.equal(data.created_at, '2020-09-17T11:49:03');
        assert.equal(data.published_at, '2020-09-17T11:49:03');
        assert.equal(data.updated_at, '2020-09-18T11:15:32');

        assert.equal(data.slug, 'sample-page');
        assert.equal(data.title, 'Sample Page');

        assert.equal(data.feature_image, 'https://mysite.com/wp-content/uploads/2020/09/sample-image-scaled.jpg');
    });

    it('Can convert a custom post type', async function () {
        const users: any[] = [];
        const options = {
            tags: true,
            addTag: null,
            featureImage: 'featuredmedia',
            url: 'https://mysite.com',
            cpt: ['mycpt']
        };
        const post = await processor.processPost(singleCptPostfixture, users, options);

        const data = post.data;

        assert.equal(data.type, 'post');
        assert.equal(data.slug, 'my-cpt-post');
        assert.equal(data.title, 'My CPT Post');

        assert.equal(data.tags.length, 7);
        assert.equal(data.tags[6].data.slug, 'hash-mycpt');
        assert.equal(data.tags[6].data.name, '#mycpt');
    });

    it('Can add a #wp-post tag when also converting a custom post type', async function () {
        const users: any[] = [];
        const options = {
            tags: true,
            addTag: null,
            featureImage: 'featuredmedia',
            url: 'https://mysite.com',
            cpt: ['mycpt']
        };
        const post = await processor.processPost(singlePostFixture, users, options);

        const data = post.data;

        assert.equal(data.tags.length, 7);
        assert.equal(data.tags[6].data.slug, 'hash-wp-post');
        assert.equal(data.tags[6].data.name, '#wp-post');
    });

    it('Can convert entities in tags names', async function () {
        const users: any[] = [];
        const options = {tags: true, addTag: null, featureImage: 'featuredmedia', url: 'https://mysite.com'};
        const post = await processor.processPost(singlePostFixture, users, options);

        const data = post.data;

        assert.equal(data.tags.length, 6);
        assert.equal(data.tags[0].data.slug, 'boop');
        assert.equal(data.tags[0].data.name, 'Boop');
        assert.equal(data.tags[1].data.slug, 'foo');
        assert.equal(data.tags[1].data.name, 'foo');
        assert.equal(data.tags[2].data.slug, 'bar-baz');
        assert.equal(data.tags[2].data.name, 'Bar & Baz');
        assert.equal(data.tags[3].data.slug, 'boop');
        assert.equal(data.tags[3].data.name, 'boop');
        assert.equal(data.tags[4].data.slug, 'beep');
        assert.equal(data.tags[4].data.name, 'beep');
        assert.equal(data.tags[5].data.slug, 'hash-wp');
        assert.equal(data.tags[5].data.name, '#wp');
    });

    it('Can include custom taxonomy terms as tags', async function () {
        const fixture = structuredClone(singlePostFixture);
        fixture._embedded['wp:term'].push([
            {
                id: 350,
                link: 'https://mysite.com/country/czech-republic',
                name: 'Czech Republic',
                slug: 'czech-republic',
                taxonomy: 'country'
            },
            {id: 12, link: 'https://mysite.com/country/romania', name: 'Romania', slug: 'romania', taxonomy: 'country'}
        ]);
        fixture._embedded['wp:term'].push([
            {id: 500, link: 'https://mysite.com/city/prague', name: 'Prague', slug: 'prague', taxonomy: 'city'}
        ]);

        const users: any[] = [];
        const options = {
            tags: true,
            addTag: null,
            featureImage: 'featuredmedia',
            url: 'https://mysite.com',
            customTaxonomies: ['country']
        };
        const post = await processor.processPost(fixture, users, options);

        const tagSlugs = post.data.tags.map((t: any) => t.data.slug);
        assert.ok(tagSlugs.includes('czech-republic'), 'should include country term czech-republic');
        assert.ok(tagSlugs.includes('romania'), 'should include country term romania');
        assert.ok(!tagSlugs.includes('prague'), 'should not include city term when not in customTaxonomies');
    });

    it('Does not include custom taxonomy terms when customTaxonomies is not set', async function () {
        const fixture = structuredClone(singlePostFixture);
        fixture._embedded['wp:term'].push([
            {
                id: 350,
                link: 'https://mysite.com/country/czech-republic',
                name: 'Czech Republic',
                slug: 'czech-republic',
                taxonomy: 'country'
            }
        ]);

        const users: any[] = [];
        const options = {tags: true, addTag: null, featureImage: 'featuredmedia', url: 'https://mysite.com'};
        const post = await processor.processPost(fixture, users, options);

        const tagSlugs = post.data.tags.map((t: any) => t.data.slug);
        assert.ok(
            !tagSlugs.includes('czech-republic'),
            'should not include country term when customTaxonomies is not set'
        );
    });

    it('processTerms handles custom taxonomies directly', function () {
        const wpTerms = [
            [{id: 1, link: 'https://mysite.com/category/news', name: 'News', slug: 'news', taxonomy: 'category'}],
            [{id: 2, link: 'https://mysite.com/tag/tech', name: 'Tech', slug: 'tech', taxonomy: 'post_tag'}],
            [
                {
                    id: 350,
                    link: 'https://mysite.com/country/romania',
                    name: 'Romania',
                    slug: 'romania',
                    taxonomy: 'country'
                }
            ]
        ];

        const result = processor.processTerms(wpTerms, true, ['country']);
        assert.equal(result.length, 3);
        assert.equal(result[0].data.slug, 'news');
        assert.equal(result[1].data.slug, 'tech');
        assert.equal(result[2].data.slug, 'romania');
    });

    it('processTerms handles multiple custom taxonomies', function () {
        const wpTerms = [
            [{id: 1, link: 'https://mysite.com/category/news', name: 'News', slug: 'news', taxonomy: 'category'}],
            [
                {
                    id: 350,
                    link: 'https://mysite.com/country/romania',
                    name: 'Romania',
                    slug: 'romania',
                    taxonomy: 'country'
                }
            ],
            [
                {
                    id: 500,
                    link: 'https://mysite.com/city/bucharest',
                    name: 'Bucharest',
                    slug: 'bucharest',
                    taxonomy: 'city'
                }
            ]
        ];

        const result = processor.processTerms(wpTerms, false, ['country', 'city']);
        assert.equal(result.length, 3);
        assert.equal(result[0].data.slug, 'news');
        assert.equal(result[1].data.slug, 'romania');
        assert.equal(result[2].data.slug, 'bucharest');
    });

    it('Can remove first image in post if same as feature image', async function () {
        const users: any[] = [];
        const options = {
            tags: true,
            addTag: null,
            featureImage: 'featuredmedia',
            url: 'https://mysite.com',
            cpt: 'mycpt'
        };
        const post = await processor.processPost(singlePostWithDuplicateImagesfixture, users, options);

        const data = post.data;

        assert.equal(
            data.html,
            '\n<h2>This is my strong headline thing.</h2>\n\n\n\n<p><em>Note: this article contains awesomeness</em></p>'
        );
    });

    it('Can use the first available author is none is set ', async function () {
        const users = [
            {
                url: 'https://mysite.com/author/admin',
                data: {
                    id: 1,
                    slug: 'admin',
                    name: 'The Admin',
                    roles: ['Contributor']
                }
            }
        ];

        const options = {tags: true, addTag: null, featureImage: 'featuredmedia', url: 'https://mysite.com'};
        const post = await processor.processPost(singlePostNoAuthorFixture, users, options);

        const data = post.data;

        assert.equal(data.author.data.slug, 'admin');
        assert.equal(data.author.data.name, 'The Admin');
    });

    it('Can add addTag to value pages', async function () {
        const users: any[] = [];

        const options = {tags: true, addTag: 'My New Tag'};
        const post = await processor.processPost(singlePagefixture, users, options);

        const data = post.data;

        assert.equal(data.tags.length, 1);

        assert.equal(data.tags[0].data.slug, 'my-new-tag');
        assert.equal(data.tags[0].data.name, 'My New Tag');
    });

    it('Can remove HTML from post titles', async function () {
        const users: any[] = [];
        const options = {};
        const post = await processor.processPost(singlePostWithHtmlInTitlefixture, users, options);

        const data = post.data;

        assert.equal(
            data.title,
            'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua'
        );
    });

    it('Can use excerpt selector & remove from content', async function () {
        const users: any[] = [];
        const options = {
            excerptSelector: 'h2'
        };
        const post = await processor.processPost(singlePostFixture, users, options);

        const data = post.data;

        assert.equal(data.custom_excerpt, 'This is my strong headline thing.');
        assert.ok(!data.html.includes('<h2><strong>This is my strong headline thing.</strong></h2>'));
    });

    it('Can use excerpt from WordPress API', async function () {
        const users: any[] = [];
        const options = {
            excerptSelector: false,
            excerpt: true
        };
        const post = await processor.processPost(singlePostFixture, users, options);

        const data = post.data;

        assert.equal(data.custom_excerpt, 'This is my strong headline thing. Here we have some excerpt content');
    });
});

describe('Process excerpt text handling', function () {
    it('Basic text', function () {
        let processed = processor.processExcerpt('Hello');
        assert.equal(processed, 'Hello');
    });

    it('Basic text in <p> tags', function () {
        let processed = processor.processExcerpt('<p>Hello world</p>');
        assert.equal(processed, 'Hello world');
    });

    it('Text with formatting tags', function () {
        let processed = processor.processExcerpt(
            '<p><p>Hello <b>world</b><br>\n\n\t\t\r\r <u>this</u>\r\n is my <span><em>excerpt</em></span></p></p>'
        );
        assert.equal(processed, 'Hello world this is my excerpt');
    });

    it('Excludes more-link elements', function () {
        let processed = processor.processExcerpt(
            '<p>Hello world <a class="more-link" href="https://example.com/post">Continue reading</a></p>'
        );
        assert.equal(processed, 'Hello world');
    });

    it('Removes excess spaces', function () {
        let processed = processor.processExcerpt('<p> Hello     world</p>');
        assert.equal(processed, 'Hello world');
    });

    it('Does not trim very long string', function () {
        let theString =
            'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Vestibulum tempus ut massa at cursus. Donec at sapien felis. Pellentesque rutrum arcu velit, eu pulvinar lorem consectetur porta. Nulla elementum dapibus ornare. Fusce in imperdiet nisl. Nulla viverra dapibus sapien id consectetur. Duis pharetra tempor ante, vel bibendum felis blandit non. Duis ut sem ac ligula finibus mattis vitae eget turpis. Praesent a dictum diam, ut pretium arcu. Aenean venenatis, sapien et euismod tincidunt, ex massa venenatis ex, non pellentesque nibh augue ac dolor. In at commodo orci, ut viverra purus. Maecenas at leo rhoncus tellus aliquet porta eu ac libero. Maecenas sagittis quis enim sed bibendum. Praesent mi nunc, mattis eu mattis ut, porta rhoncus felis. Phasellus elit est, vehicula non elit sed, tempor elementum felis. Nullam imperdiet porttitor enim non ultrices. Pellentesque dignissim sem sed tempus lacinia. Proin gravida mollis justo sed convallis. Morbi mattis est tincidunt est pharetra pulvinar. Vivamus scelerisque gravida cursus. Pellentesque non lorem ultrices, eleifend enim sed, gravida erat. Interdum et malesuada fames ac ante ipsum primis in faucibus. Pellentesque faucibus eget magna at facilisis. Praesent feugiat lacinia sem, eu blandit ipsum fermentum eu.';
        let processed = processor.processExcerpt(`<p><p>${theString}</p></p>`);
        assert.equal(processed, theString);
    });
});

describe('Process WordPress HTML', function () {
    it('Can process basic HTML', async function () {
        const html = `<p>This is an example page. It&#8217;s different from a blog post.</p><ul><li>Lorem</li><li>Ipsum</li></ul><p><strong>Dolor</strong> <a href="https://ghost.org" title="Try Ghost">sit</a> <em>amet</em>.</p>`;

        const processed = await processor.processContent({html});

        // jsdom decodes HTML entities to their actual characters (&#8217; -> ')
        assert.equal(
            processed,
            `<p>This is an example page. It\u2019s different from a blog post.</p><ul><li>Lorem</li><li>Ipsum</li></ul><p><strong>Dolor</strong> <a href="https://ghost.org" title="Try Ghost">sit</a> <em>amet</em>.</p>`
        );
    });

    describe('Instagram embeds', function () {
        it('Builds an iframe embed from a valid Instagram permalink', async function () {
            const html = `<blockquote class="instagram-media" data-instgrm-permalink="https://www.instagram.com/p/CxYz123AbC/"></blockquote>`;

            const processed = await processor.processContent({html});

            assert.ok(processed.includes('<figure class="instagram">'));
            assert.ok(processed.includes('<iframe src="https://www.instagram.com/p/CxYz123AbC/embed/captioned/"'));
        });

        it('Strips query params from the permalink', async function () {
            const html = `<blockquote class="instagram-media" data-instgrm-permalink="https://www.instagram.com/p/CxYz123AbC/?utm_source=ig"></blockquote>`;

            const processed = await processor.processContent({html});

            assert.ok(processed.includes('<iframe src="https://www.instagram.com/p/CxYz123AbC/embed/captioned/"'));
            assert.ok(!processed.includes('utm_source'));
        });

        it('Does not build an iframe for a javascript: permalink', async function () {
            const html = `<blockquote class="instagram-media" data-instgrm-permalink="javascript:alert(1)"></blockquote>`;

            const processed = await processor.processContent({html});

            // The unsafe permalink is skipped: no iframe is created, the blockquote is left untouched
            assert.ok(!processed.includes('<iframe'));
            assert.ok(!processed.includes('embed/captioned'));
        });

        it('Does not build an iframe for a non-Instagram host', async function () {
            const html = `<blockquote class="instagram-media" data-instgrm-permalink="https://evil.example.com/foo"></blockquote>`;

            const processed = await processor.processContent({html});

            assert.ok(!processed.includes('<iframe'));
            assert.ok(!processed.includes('embed/captioned'));
        });

        it('Percent-encodes HTML meta-characters in the permalink so they cannot break out of the src', async function () {
            // A crafted permalink on a real Instagram host, with HTML meta-characters in the path
            const html = `<blockquote class="instagram-media" data-instgrm-permalink="https://www.instagram.com/p/abc&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;/"></blockquote>`;

            const processed = await processor.processContent({html});

            // An iframe is still built (valid host), but the meta-characters are percent-encoded
            assert.ok(
                processed.includes(
                    '<iframe src="https://www.instagram.com/p/abc%22%3E%3Cscript%3Ealert(1)%3C/script%3E/embed/captioned/"'
                )
            );
            // No raw HTML injection survives
            assert.ok(!processed.includes('"><script>'));
            assert.ok(!processed.includes('<script>alert(1)'));
        });
    });

    it('Can wrap a nested unordered list in a HTML card', async function () {
        const html = `<ul><li>Lorem</li><li>Ipsum<ul><li>Sit Amet</li></ul></li></ul>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<!--kg-card-begin: html--><ul><li>Lorem</li><li>Ipsum<ul><li>Sit Amet</li></ul></li></ul><!--kg-card-end: html-->'
        );
    });

    it('Can wrap a nested ordered list in a HTML card', async function () {
        const html = `<ol><li>Lorem</li><li>Ipsum<ol><li>Sit Amet</li></ol></li></ol>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<!--kg-card-begin: html--><ol><li>Lorem</li><li>Ipsum<ol><li>Sit Amet</li></ol></li></ol><!--kg-card-end: html-->'
        );
    });

    it('Can wrap an ordered list with `type` attr in a HTML card', async function () {
        const html = `<ol type="a"><li>Lorem</li><li>Ipsum</li></ol>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<!--kg-card-begin: html--><ol type="a"><li>Lorem</li><li>Ipsum</li></ol><!--kg-card-end: html-->'
        );
    });

    it('Can wrap an ordered list with `start` attr in a HTML card', async function () {
        const html = `<ol start="2"><li>Lorem</li><li>Ipsum</li></ol>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<!--kg-card-begin: html--><ol start="2"><li>Lorem</li><li>Ipsum</li></ol><!--kg-card-end: html-->'
        );
    });

    it('Can wrap an list that contains a list item with a `value` attribute n a HTML card', async function () {
        const html = `<ul><li value="10">Lorem</li><li>Ipsum</li></ul><ol><li value="10">Lorem</li><li>Ipsum</li></ol>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<!--kg-card-begin: html--><ul><li value="10">Lorem</li><li>Ipsum</li></ul><!--kg-card-end: html--><!--kg-card-begin: html--><ol><li value="10">Lorem</li><li>Ipsum</li></ol><!--kg-card-end: html-->'
        );
    });

    it('Can wrap an list in a div that contains a list item with a `value` attribute n a HTML card', async function () {
        const html = `<div><ul><li value="10">Lorem</li><li>Ipsum</li></ul><ol><li value="10">Lorem</li><li>Ipsum</li></ol></div>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<div><!--kg-card-begin: html--><ul><li value="10">Lorem</li><li>Ipsum</li></ul><!--kg-card-end: html--><!--kg-card-begin: html--><ol><li value="10">Lorem</li><li>Ipsum</li></ol><!--kg-card-end: html--></div>'
        );
    });

    it('Can leave image divs alone', async function () {
        const html = `<div style="padding: 20px; background: #ff6600;"><img src="https://example.com/images/photo.jpg" /></div>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<div style="padding: 20px; background: #ff6600;"><img src="https://example.com/images/photo.jpg"></div>'
        );
    });

    it('Can wrap styled elements in a HTML card', async function () {
        const html = `<div style="padding: 20px; background: #ff6600;"><p>Hello</p></div>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<!--kg-card-begin: html--><div style="padding: 20px; background: #ff6600;"><p>Hello</p></div><!--kg-card-end: html-->'
        );
    });

    it('Can find & update smaller images', async function () {
        const html = `<img src="https://mysite.com/wp-content/uploads/2020/06/image-300x200.png" /><img src="https://mysite.com/wp-content/uploads/2020/06/another-image-1200x800.png" />`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<img src="https://mysite.com/wp-content/uploads/2020/06/image.png"><img src="https://mysite.com/wp-content/uploads/2020/06/another-image.png">'
        );
    });

    it('Can handle images in .wp-caption div', async function () {
        const html = `<div id="attachment_437" style="width: 510px" class="wp-caption aligncenter"><a href="http:/example.com/wp-content/uploads/2015/04/photo.jpg"><img aria-describedby="caption-attachment-437" class="wp-image-437" src="http:/example.com/wp-content/uploads/2015/04/photo.jpg" alt="My photo alt" width="500" height="355" data-wp-pid="437" /></a><p id="caption-attachment-437" class="wp-caption-text">My photo caption</p></div>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<figure class="kg-card kg-image-card kg-card-hascaption"><img src="http:/example.com/wp-content/uploads/2015/04/photo.jpg" class="kg-image" alt="My photo alt" loading="lazy"><figcaption>My photo caption</figcaption></figure>'
        );
    });

    it('Can find & remove links around images that link to the same image', async function () {
        const html = `<a href="https://mysite.com/wp-content/uploads/2020/06/image.png"><img src="https://mysite.com/wp-content/uploads/2020/06/image-300x200.png" /></a><a href="https://mysite.com"><img src="https://mysite.com/wp-content/uploads/2020/06/image-300x200.png" /></a><a href="https://mysite.com/wp-content/uploads/2020/06/another-image.png"><img src="https://mysite.com/wp-content/uploads/2020/06/image-300x200.png" /></a>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<img src="https://mysite.com/wp-content/uploads/2020/06/image.png"><a href="https://mysite.com"><img src="https://mysite.com/wp-content/uploads/2020/06/image.png"></a><a href="https://mysite.com/wp-content/uploads/2020/06/another-image.png"><img src="https://mysite.com/wp-content/uploads/2020/06/image.png"></a>'
        );
    });

    it('Can convert a standalone linked image paragraph to an image card', async function () {
        const html = `<p><a href="https://example.com/destination" target="_blank" rel="nofollow noopener"><img loading="lazy" class="aligncenter size-full wp-image-12345" src="__GHOST_URL__/content/images/example/wp-content/uploads/2020/01/example-image.jpg" alt="Example image." width="600" height="900"></a></p>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<figure class="kg-card kg-image-card"><a href="https://example.com/destination" target="_blank" rel="nofollow noopener"><img loading="lazy" class="aligncenter size-full wp-image-12345 kg-image" src="__GHOST_URL__/content/images/example/wp-content/uploads/2020/01/example-image.jpg" alt="Example image." width="600" height="900"></a></figure>'
        );
    });

    it('Does not convert a linked image paragraph containing other content to an image card', async function () {
        const html = `<p>Before <a href="https://example.com"><img src="https://example.com/image.jpg">After</a></p>`;

        const processed = await processor.processContent({html});

        assert.equal(processed, html);
    });

    it('Does not nest an image card inside an existing figure', async function () {
        const html = `<figure class="wp-block-image"><p><a href="https://example.com"><img src="https://example.com/image.jpg"></a></p></figure>`;

        const processed = await processor.processContent({html});

        assert.equal(processed, html);
    });

    it('Can handle a single button element', async function () {
        const html = `<div class="wp-container-1 is-horizontal is-content-justification-center wp-block-buttons">
        <div class="wp-block-button"><a class="wp-block-button__link" href="https://ghost.org" target="_blank" rel="noreferrer noopener">Ghost</a></div>
        </div>`;
        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<div class="kg-card kg-button-card kg-align-center"><a href="https://ghost.org" class="kg-btn kg-btn-accent">Ghost</a></div>'
        );
    });

    it('Can handle a multiple button element', async function () {
        const html = `<div class="wp-container-2 wp-block-buttons"><div class="wp-block-button"><a class="wp-block-button__link" href="Ghost.org">Hello</a></div><div class="wp-block-button"><a class="wp-block-button__link" href="apple.com">World</a></div></div>`;
        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<div class="kg-card kg-button-card kg-align-left"><a href="Ghost.org" class="kg-btn kg-btn-accent">Hello</a></div><div class="kg-card kg-button-card kg-align-left"><a href="apple.com" class="kg-btn kg-btn-accent">World</a></div>'
        );
    });

    it('Can process audio files', async function () {
        const html = `<figure class="wp-block-audio"><audio controls="" src="http://example.com/wp-content/uploads/2021/12/audio.mp3"></audio><figcaption>My audio file</figcaption></figure>`;
        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<!--kg-card-begin: html--><figure class="wp-block-audio"><audio style="width:100%" controls src="http://example.com/wp-content/uploads/2021/12/audio.mp3"></audio><figcaption>My audio file</figcaption></figure><!--kg-card-end: html-->'
        );
    });

    it('Can process autoplay audio files', async function () {
        const html = `<figure class="wp-block-audio"><audio controls="" src="http://example.com/wp-content/uploads/2021/12/audio.mp3" autoplay=""></audio><figcaption>My autoplay audio file</figcaption></figure>`;
        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<!--kg-card-begin: html--><figure class="wp-block-audio"><audio style="width:100%" controls src="http://example.com/wp-content/uploads/2021/12/audio.mp3" autoplay></audio><figcaption>My autoplay audio file</figcaption></figure><!--kg-card-end: html-->'
        );
    });

    it('Can process looped audio files', async function () {
        const html = `<figure class="wp-block-audio"><audio controls="" src="http://example.com/wp-content/uploads/2021/12/audio.mp3" loop=""></audio><figcaption>My looped audio file</figcaption></figure>`;
        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<!--kg-card-begin: html--><figure class="wp-block-audio"><audio style="width:100%" controls src="http://example.com/wp-content/uploads/2021/12/audio.mp3" loop></audio><figcaption>My looped audio file</figcaption></figure><!--kg-card-end: html-->'
        );
    });

    it('Can process looped autoplay audio files', async function () {
        const html = `<figure class="wp-block-audio"><audio controls="" src="http://example.com/wp-content/uploads/2021/12/audio.mp3" autoplay="" loop=""></audio><figcaption>My looped autoplay audio file</figcaption></figure>`;
        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<!--kg-card-begin: html--><figure class="wp-block-audio"><audio style="width:100%" controls src="http://example.com/wp-content/uploads/2021/12/audio.mp3" autoplay loop></audio><figcaption>My looped autoplay audio file</figcaption></figure><!--kg-card-end: html-->'
        );
    });

    it('Can remove elements by CSS selector', async function () {
        const html = `<p>Lorem ipsum dolor sit amet, consectetur adipiscing elit. Morbi sagittis vel purus sed placerat.</p><div class="ads"><img src="#" /></div><p>Proin est justo, mollis non turpis et, suscipit consequat orci.</p><script src="https://addnetwork.example.com"></script>`;
        let options = {
            removeSelectors: '.ads, script[src*="https://addnetwork.example.com"]'
        };
        const processed = await processor.processContent({html, options});

        assert.equal(
            processed,
            '<p>Lorem ipsum dolor sit amet, consectetur adipiscing elit. Morbi sagittis vel purus sed placerat.</p><p>Proin est justo, mollis non turpis et, suscipit consequat orci.</p>'
        );
    });

    it('Can change image data-gif to src', async function () {
        const html =
            '<img src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" data-gif="https://example.com/wp-content/uploads/2022/08/3.gif" />';

        const processed = await processor.processContent({html});

        assert.equal(processed, '<img src="https://example.com/wp-content/uploads/2022/08/3.gif">');
    });

    it('Can change image data-src to src', async function () {
        const html =
            '<img src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" data-src="https://example.com/wp-content/uploads/2022/08/3.jpg" />';

        const processed = await processor.processContent({html});

        assert.equal(processed, '<img src="https://example.com/wp-content/uploads/2022/08/3.jpg">');
    });

    it('Only copies HTTP(S) lazy-load URLs, resolved against the site URL', async function () {
        const html =
            '<img src="placeholder.gif" data-src="javascript:alert(1)"><img data-gif="/uploads/a.gif"><img data-src="//cdn.example.com/b.jpg">';

        const processed = await processor.processContent({html, options: {url: 'https://example.com/blog/'}});

        assert.equal(
            processed,
            '<img src="placeholder.gif"><img src="https://example.com/uploads/a.gif"><img src="https://cdn.example.com/b.jpg">'
        );
    });

    it('Escapes page text when rebuilding buttons and embed links', async function () {
        const html =
            '<div class="wp-block-buttons"><div class="wp-block-button"><a class="wp-block-button__link">&lt;b&gt;Go&lt;/b&gt;</a></div></div><figure class="wp-block-embed is-type-wp-embed"><div class="wp-block-embed__wrapper"><blockquote class="wp-embedded-content"><a href="https://example.com/?a=&quot;1&quot;">&lt;i&gt;Title&lt;/i&gt;</a></blockquote></div></figure>';

        const processed = await processor.processContent({html, options: {scrape: ['none']}});

        assert.equal(
            processed,
            '<div class="kg-card kg-button-card kg-align-left"><a href class="kg-btn kg-btn-accent">&lt;b&gt;Go&lt;/b&gt;</a></div><p><a href="https://example.com/?a=&quot;1&quot;">&lt;i&gt;Title&lt;/i&gt;</a></p>'
        );
    });

    it('Can remove duplicate <noscript> images', async function () {
        const html = `<div class="elementor-image"><img decoding="async" width="700" height="624" src="https://www.example.com.com/wp-content/uploads/2023/02/sample.png" class="attachment-medium_large size-medium_large wp-image-1234 lazyload" alt="" data-srcset="https://www.example.com.com/wp-content/uploads/2023/02/sample.png 700w, https://www.restlesscommunications.com/wp-content/uploads/2023/02/sample-300x267.png 300w" sizes="(max-width: 700px) 100vw, 700px" /><noscript><img decoding="async" width="700" height="624" src="https://www.example.com.com/wp-content/uploads/2023/02/sample.png" class="attachment-medium_large size-medium_large wp-image-1234 lazyload" alt="" srcset="https://www.example.com.com/wp-content/uploads/2023/02/sample.png 700w, https://www.restlesscommunications.com/wp-content/uploads/2023/02/sample-300x267.png 300w" sizes="(max-width: 700px) 100vw, 700px" /></noscript></div>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<div class="elementor-image"><img width="700" height="624" src="https://www.example.com.com/wp-content/uploads/2023/02/sample.png" class="attachment-medium_large size-medium_large wp-image-1234 lazyload" alt data-srcset="https://www.example.com.com/wp-content/uploads/2023/02/sample.png 700w, https://www.restlesscommunications.com/wp-content/uploads/2023/02/sample-300x267.png 300w"></div>'
        );
    });

    it('Can remove duplicate <noscript> images with data-src (type 1)', async function () {
        const html = `<div class="elementor-image"><img decoding="async" width="700" height="624" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" data-src="https://www.example.com.com/wp-content/uploads/2023/02/sample.png" class="attachment-medium_large size-medium_large wp-image-1234 lazyload" alt="" data-srcset="https://www.example.com.com/wp-content/uploads/2023/02/sample.png 700w, https://www.restlesscommunications.com/wp-content/uploads/2023/02/sample-300x267.png 300w" sizes="(max-width: 700px) 100vw, 700px" /><noscript><img decoding="async" width="700" height="624" src="https://www.example.com.com/wp-content/uploads/2023/02/sample.png" class="attachment-medium_large size-medium_large wp-image-1234 lazyload" alt="" srcset="https://www.example.com.com/wp-content/uploads/2023/02/sample.png 700w, https://www.restlesscommunications.com/wp-content/uploads/2023/02/sample-300x267.png 300w" sizes="(max-width: 700px) 100vw, 700px" /></noscript></div>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<div class="elementor-image"><img width="700" height="624" src="https://www.example.com.com/wp-content/uploads/2023/02/sample.png" class="attachment-medium_large size-medium_large wp-image-1234 lazyload" alt data-srcset="https://www.example.com.com/wp-content/uploads/2023/02/sample.png 700w, https://www.restlesscommunications.com/wp-content/uploads/2023/02/sample-300x267.png 300w"></div>'
        );
    });

    it('Can remove duplicate <noscript> images with data-src (type 2)', async function () {
        const html = `<img decoding="async" class="alignnone wp-image-1234 size-full lazyload" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" data-src="https://example.com/wp-content/uploads/2021/photo.jpg" alt="Photo description" width="1000" height="1500" data-srcset="https://i0.wp.com/example.com/wp-content/uploads/2021/photo.jpg?w=1000&amp;ssl=1 1000w, https://i0.wp.com/example.com/wp-content/uploads/2021/photo.jpg?resize=200%2C300&amp;ssl=1 200w, https://i0.wp.com/example.com/wp-content/uploads/2021/photo.jpg?resize=768%2C1152&amp;ssl=1 768w, https://i0.wp.com/example.com/wp-content/uploads/2021/photo.jpg?resize=600%2C900&amp;ssl=1 600w" sizes="(max-width: 1000px) 100vw, 1000px" /><noscript><img decoding="async" class="alignnone wp-image-1234 size-full lazyload" src="https://i0.wp.com/example.com/wp-content/uploads/2021/photo.jpg?resize=1000%2C1500&#038;ssl=1" alt="Photo description" width="1000" height="1500" srcset="https://i0.wp.com/example.com/wp-content/uploads/2021/photo.jpg?w=1000&amp;ssl=1 1000w, https://i0.wp.com/example.com/wp-content/uploads/2021/photo.jpg?resize=200%2C300&amp;ssl=1 200w, https://i0.wp.com/example.com/wp-content/uploads/2021/photo.jpg?resize=768%2C1152&amp;ssl=1 768w, https://i0.wp.com/example.com/wp-content/uploads/2021/photo.jpg?resize=600%2C900&amp;ssl=1 600w" sizes="(max-width: 1000px) 100vw, 1000px" data-recalc-dims="1" /></noscript>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<img class="alignnone wp-image-1234 size-full lazyload" src="https://example.com/wp-content/uploads/2021/photo.jpg" alt="Photo description" width="1000" height="1500" data-srcset="https://i0.wp.com/example.com/wp-content/uploads/2021/photo.jpg?w=1000&amp;ssl=1 1000w, https://i0.wp.com/example.com/wp-content/uploads/2021/photo.jpg?resize=200%2C300&amp;ssl=1 200w, https://i0.wp.com/example.com/wp-content/uploads/2021/photo.jpg?resize=768%2C1152&amp;ssl=1 768w, https://i0.wp.com/example.com/wp-content/uploads/2021/photo.jpg?resize=600%2C900&amp;ssl=1 600w">'
        );
    });

    it('Can remove duplicate <noscript> images with data-src (type 3)', async function () {
        const html = `<img decoding="async" class="alignnone size-large wp-image-22700 lazyload" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" data-src="https://example.com/wp-content/uploads/2020/05/photo-1000x1497.jpg" alt="My photo" width="1000" height="1497" data-srcset="https://i0.wp.com/example.com/wp-content/uploads/2020/05/photo.jpg?resize=1000%2C1497&amp;ssl=1 1000w, https://i0.wp.com/example.com/wp-content/uploads/2020/05/photo.jpg?resize=200%2C300&amp;ssl=1 200w, https://i0.wp.com/example.com/wp-content/uploads/2020/05/photo.jpg?resize=768%2C1150&amp;ssl=1 768w, https://i0.wp.com/example.com/wp-content/uploads/2020/05/photo.jpg?resize=600%2C898&amp;ssl=1 600w, https://i0.wp.com/example.com/wp-content/uploads/2020/05/photo.jpg?w=1002&amp;ssl=1 1002w" sizes="(max-width: 1000px) 100vw, 1000px" /><noscript><img decoding="async" class="alignnone size-large wp-image-22700 lazyload" src="https://i0.wp.com/example.com/wp-content/uploads/2020/05/photo.jpg?resize=1000%2C1497&#038;ssl=1" alt="My photo" width="1000" height="1497" srcset="https://i0.wp.com/example.com/wp-content/uploads/2020/05/photo.jpg?resize=1000%2C1497&amp;ssl=1 1000w, https://i0.wp.com/example.com/wp-content/uploads/2020/05/photo.jpg?resize=200%2C300&amp;ssl=1 200w, https://i0.wp.com/example.com/wp-content/uploads/2020/05/photo.jpg?resize=768%2C1150&amp;ssl=1 768w, https://i0.wp.com/example.com/wp-content/uploads/2020/05/photo.jpg?resize=600%2C898&amp;ssl=1 600w, https://i0.wp.com/example.com/wp-content/uploads/2020/05/photo.jpg?w=1002&amp;ssl=1 1002w" sizes="(max-width: 1000px) 100vw, 1000px" data-recalc-dims="1" /></noscript>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<img class="alignnone size-large wp-image-22700 lazyload" src="https://example.com/wp-content/uploads/2020/05/photo.jpg" alt="My photo" width="1000" height="1497" data-srcset="https://i0.wp.com/example.com/wp-content/uploads/2020/05/photo.jpg?resize=1000%2C1497&amp;ssl=1 1000w, https://i0.wp.com/example.com/wp-content/uploads/2020/05/photo.jpg?resize=200%2C300&amp;ssl=1 200w, https://i0.wp.com/example.com/wp-content/uploads/2020/05/photo.jpg?resize=768%2C1150&amp;ssl=1 768w, https://i0.wp.com/example.com/wp-content/uploads/2020/05/photo.jpg?resize=600%2C898&amp;ssl=1 600w, https://i0.wp.com/example.com/wp-content/uploads/2020/05/photo.jpg?w=1002&amp;ssl=1 1002w">'
        );
    });

    it('Can conbine <p> tags in <blockquote>s', async function () {
        const html = `<blockquote><p>Paragraph 1</p><p>Paragraph 2</p><p>Paragraph 3</p></blockquote>`;

        const processed = await processor.processContent({html});

        assert.equal(processed, '<blockquote><p>Paragraph 1<br><br>Paragraph 2<br><br>Paragraph 3</p></blockquote>');
    });

    it('Can ignore empty <p> tags when combining <blockquote> content', async function () {
        const html = `<blockquote><p>Paragraph 1</p><p>&nbsp;</p><p>Paragraph 2</p></blockquote>`;

        const processed = await processor.processContent({html});

        assert.equal(processed, '<blockquote><p>Paragraph 1<br><br>Paragraph 2</p></blockquote>');
    });

    it('Can handle <cite> tags in <blockquote>s', async function () {
        const html = `<blockquote class="wp-block-quote"><p><em>Lorem ipsum,<br>dolor simet.<br>Lorem Ipsum.<br>Dolor Simet.</em></p><cite>Person Name, Role. <em>Company</em>. Country.</cite></blockquote>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<blockquote><p><em>Lorem ipsum,<br>dolor simet.<br>Lorem Ipsum.<br>Dolor Simet.</em><br><br>Person Name, Role. <em>Company</em>. Country.</p></blockquote>'
        );
    });

    it('Can convert YouTube embeds from text', async function () {
        const html = `<figure class="wp-block-embed is-type-video is-provider-youtube wp-block-embed-youtube wp-embed-aspect-16-9 wp-has-aspect-ratio"><div class="wp-block-embed__wrapper">
        https://youtu.be/1234abcd123
        </div></figure>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<figure class="kg-card kg-embed-card"><iframe width="160" height="90" src="https://www.youtube.com/embed/1234abcd123?feature=oembed" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></figure>'
        );
    });

    it('Can convert YouTube embeds from text with figcaption', async function () {
        const html = `<figure class="wp-block-embed is-type-video is-provider-youtube wp-block-embed-youtube wp-embed-aspect-16-9 wp-has-aspect-ratio"><div class="wp-block-embed__wrapper">https://youtu.be/abcd1234?si=bcde2345</div><figcaption class="wp-element-caption"><em>Lorem ipsum video figcapion</em>.</figcaption></figure>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<figure class="kg-card kg-embed-card"><iframe width="160" height="90" src="https://www.youtube.com/embed/abcd1234?feature=oembed" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe><figcaption>Lorem ipsum video figcapion.</figcaption></figure>'
        );
    });

    it('Can convert YouTube Shorts embeds from text', async function () {
        const html = `<!-- wp:embed {"url":"https://www.youtube.com/shorts/aBcD3fGh1jK","type":"video","providerNameSlug":"youtube","responsive":true,"align":"left","className":"wp-embed-aspect-9-16 wp-has-aspect-ratio"} -->
<figure class="wp-block-embed alignleft is-type-video is-provider-youtube wp-block-embed-youtube wp-embed-aspect-9-16 wp-has-aspect-ratio"><div class="wp-block-embed__wrapper">
https://www.youtube.com/shorts/aBcD3fGh1jK
</div></figure>
<!-- /wp:embed -->`;

        const processed = await processor.processContent({html});

        assert.ok(
            processed.includes(
                '<iframe width="90" height="160" src="https://www.youtube.com/embed/aBcD3fGh1jK?feature=oembed"'
            )
        );
    });

    it('Sizes YouTube embeds from the wp-embed-aspect class', async function () {
        const embed = (aspectClass: string) =>
            `<figure class="wp-block-embed is-type-video is-provider-youtube wp-block-embed-youtube ${aspectClass}"><div class="wp-block-embed__wrapper">https://www.youtube.com/watch?v=aBcD3fGh1jK</div></figure>`;

        const wide = await processor.processContent({html: embed('wp-embed-aspect-15-10 wp-has-aspect-ratio')});
        assert.ok(wide.includes('<iframe width="150" height="100" '));

        const tall = await processor.processContent({html: embed('wp-embed-aspect-7-18 wp-has-aspect-ratio')});
        assert.ok(tall.includes('<iframe width="70" height="180" '));

        const noAspect = await processor.processContent({html: embed('')});
        assert.ok(noAspect.includes('<iframe width="160" height="90" '));
    });

    it('Can convert YouTube embeds from iframe src', async function () {
        const html = `<figure class="wp-block-embed is-type-video is-provider-youtube wp-block-embed-youtube wp-embed-aspect-16-9 wp-has-aspect-ratio"><div class="wp-block-embed__wrapper"><span class="embed-youtube" style="text-align:center; display: block;"><iframe loading="lazy" class="youtube-player" width="640" height="360" src="https://www.youtube.com/embed/1234abcd123?version=3&#038;rel=1&#038;showsearch=0&#038;showinfo=1&#038;iv_load_policy=1&#038;fs=1&#038;hl=en-NZ&#038;autohide=2&#038;wmode=transparent" allowfullscreen="true" style="border:0;" sandbox="allow-scripts allow-same-origin allow-popups allow-presentation allow-popups-to-escape-sandbox"></iframe></span></div></figure>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<figure class="kg-card kg-embed-card"><iframe width="160" height="90" src="https://www.youtube.com/embed/1234abcd123?feature=oembed" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></figure>'
        );
    });

    it('Can convert Twitter embed', async function () {
        const html = `<figure class="wp-block-embed is-type-rich is-provider-twitter wp-block-embed-twitter"><div class="wp-block-embed__wrapper">https://twitter.com/example/status/12345678</div></figure>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<!--kg-card-begin: embed--><figure class="kg-card kg-embed-card"><blockquote class="twitter-tweet"><a href="https://twitter.com/example/status/12345678"></a></blockquote><script charset="utf-8" src="https://platform.twitter.com/widgets.js" async></script></figure><!--kg-card-end: embed-->'
        );
    });

    it('Can convert WP post embed', async function () {
        const mockFileCache = {
            hasFile: (filename: string) => {
                // Filename is derived from bookmarkHref: https://www.example.org/2025/04/03/lorem-ipsum/
                return filename === 'https___www_example_org_2025_04_03_lorem_ipsum_.json';
            },
            readTmpJSONFile: () => ({
                responseData: {
                    title: 'Lorem Ipsum',
                    description: 'A sample description',
                    image: 'https://www.example.org/images/featured.jpg',
                    icon: 'https://www.example.org/favicon.ico',
                    publisher: 'Example Publisher'
                }
            })
        };

        const html = `<figure class="wp-block-embed is-type-wp-embed is-provider-the-example wp-block-embed-the-example"><div class="wp-block-embed__wrapper"><blockquote class="wp-embedded-content" data-secret="qwertyTVih"><a href="https://www.example.org/2025/04/03/lorem-ipsum/">Lorem Ipsum</a></blockquote><iframe loading="lazy" class="wp-embedded-content" sandbox="allow-scripts" security="restricted" style="position: absolute; visibility: hidden;" title="&#8220;Lorem Ipsum&#8221; &#8212; The Urbanist" src="https://www.example.org/2025/04/03/lorem-ipsum/embed/#?secret=abcd#?secret=qwertyTVih" data-secret="qwertyTVih" width="600" height="338" frameborder="0" marginwidth="0" marginheight="0" scrolling="no"></iframe></div></figure>`;

        const processed = await processor.processContent({
            html,
            fileCache: mockFileCache,
            options: {
                scrape: ['all']
            }
        });

        assert.equal(
            processed,
            '<!--kg-card-begin: html--><figure class="kg-card kg-bookmark-card"><a class="kg-bookmark-container" href="https://www.example.org/2025/04/03/lorem-ipsum/"><div class="kg-bookmark-content"><div class="kg-bookmark-title">Lorem Ipsum</div><div class="kg-bookmark-description">A sample description</div><div class="kg-bookmark-metadata"><img class="kg-bookmark-icon" src="https://www.example.org/favicon.ico" alt><span class="kg-bookmark-author">Example Publisher</span></div></div><div class="kg-bookmark-thumbnail"><img src="https://www.example.org/images/featured.jpg" alt></div></a></figure><!--kg-card-end: html-->'
        );
    });

    it('Can convert WP post embed to link when scrape fails', async function () {
        const mockFileCache = {
            hasFile: () => {
                // eslint-disable-next-line ghost/ghost-custom/no-native-error
                throw new Error('Scrape failed');
            }
        };

        const html = `<figure class="wp-block-embed is-type-wp-embed is-provider-the-example wp-block-embed-the-example"><div class="wp-block-embed__wrapper"><blockquote class="wp-embedded-content" data-secret="qwertyTVih"><a href="https://www.example.org/2025/04/03/lorem-ipsum/">Lorem Ipsum</a></blockquote><iframe loading="lazy" class="wp-embedded-content" sandbox="allow-scripts" security="restricted" style="position: absolute; visibility: hidden;" title="&#8220;Lorem Ipsum&#8221; &#8212; The Urbanist" src="https://www.example.org/2025/04/03/lorem-ipsum/embed/#?secret=abcd#?secret=qwertyTVih" data-secret="qwertyTVih" width="600" height="338" frameborder="0" marginwidth="0" marginheight="0" scrolling="no"></iframe></div></figure>`;

        const processed = await processor.processContent({
            html,
            fileCache: mockFileCache,
            options: {
                scrape: ['all']
            }
        });

        assert.equal(processed, '<p><a href="https://www.example.org/2025/04/03/lorem-ipsum/">Lorem Ipsum</a></p>');
    });

    it('Can convert WP post embed to link when scrape option is not enabled', async function () {
        const html = `<figure class="wp-block-embed is-type-wp-embed is-provider-the-example wp-block-embed-the-example"><div class="wp-block-embed__wrapper"><blockquote class="wp-embedded-content" data-secret="qwertyTVih"><a href="https://www.example.org/2025/04/03/lorem-ipsum/">Lorem Ipsum</a></blockquote><iframe loading="lazy" class="wp-embedded-content" sandbox="allow-scripts" security="restricted" style="position: absolute; visibility: hidden;" title="&#8220;Lorem Ipsum&#8221; &#8212; The Urbanist" src="https://www.example.org/2025/04/03/lorem-ipsum/embed/#?secret=abcd#?secret=qwertyTVih" data-secret="qwertyTVih" width="600" height="338" frameborder="0" marginwidth="0" marginheight="0" scrolling="no"></iframe></div></figure>`;

        const processed = await processor.processContent({html});

        assert.equal(processed, '<p><a href="https://www.example.org/2025/04/03/lorem-ipsum/">Lorem Ipsum</a></p>');
    });

    it('Can convert a list-based gallery', async function () {
        const html = `<ul class="wp-block-gallery alignwide columns-3 is-cropped">
            <li class="blocks-gallery-item">
                <figure>
                    <a href="https://example.com/wp-content/uploads/2024/07/photo1.jpg">
                        <img width="500" height="375" src="https://example.com/wp-content/uploads/2024/07/photo1.jpg" class="attachment-large size-large" alt="" data-full="https://example.com/wp-content/uploads/2024/07/photo1.jpg" loading="lazy">
                    </a>
                </figure>
            </li>
            <li class="blocks-gallery-item">
                <figure>
                    <a href="https://example.com/wp-content/uploads/2024/07/photo2.jpg">
                        <img width="500" height="375" src="https://example.com/wp-content/uploads/2024/07/photo2.jpg" class="attachment-large size-large" alt="" data-full="https://example.com/wp-content/uploads/2024/07/photo2.jpg" loading="lazy">
                    </a>
                </figure>
            </li>
            <li class="blocks-gallery-item">
                <figure>
                    <a href="https://example.com/wp-content/uploads/2024/07/photo3.jpg">
                        <img loading="lazy" width="500" height="375" src="https://example.com/wp-content/uploads/2024/07/photo3.jpg" class="attachment-large size-large" alt="">
                    </a>
                </figure>
            </li>
            <li class="blocks-gallery-item">
                <figure>
                    <a href="https://example.com/wp-content/uploads/2024/07/photo4.jpg">
                        <img loading="lazy" width="500" height="375" src="https://example.com/wp-content/uploads/2024/07/photo4.jpg" class="attachment-large size-large" alt="">
                    </a>
                </figure>
            </li>
        </ul>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<figure class="kg-card kg-gallery-card kg-width-wide"><div class="kg-gallery-container"><div class="kg-gallery-row"><div class="kg-gallery-image"><img src="https://example.com/wp-content/uploads/2024/07/photo1.jpg" width="500" height="375" loading="lazy" alt></div><div class="kg-gallery-image"><img src="https://example.com/wp-content/uploads/2024/07/photo2.jpg" width="500" height="375" loading="lazy" alt></div><div class="kg-gallery-image"><img src="https://example.com/wp-content/uploads/2024/07/photo4.jpg" width="500" height="375" loading="lazy" alt></div></div><div class="kg-gallery-row"><div class="kg-gallery-image"><img src="https://example.com/wp-content/uploads/2024/07/photo3.jpg" width="500" height="375" loading="lazy" alt></div></div></div></figure>'
        );
    });

    it('Can convert a figure-based gallery', async function () {
        const html = `<figure class="wp-block-gallery has-nested-images columns-default is-cropped wp-block-gallery-1 is-layout-flex wp-block-gallery-is-layout-flex">
                <figure class="wp-block-image size-large">
                    <a href="https://example.org/wp-content/uploads/2021/01/landscape.jpg">
                        <img width="1000"  height="667"  class="wp-image-24259" src="https://example.org/wp-content/uploads/2021/01/landscape.jpg">
                    </a>
                </figure>
                <figure class="wp-block-image size-large">
                    <a href="https://example.org/wp-content/uploads/2020/12/portrait.jpg">
                        <img width="1000"  height="750"  class="wp-image-24166" src="https://example.org/wp-content/uploads/2020/12/portrait.jpg"  >
                    </a>
                </figure>
            </figure>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<figure class="kg-card kg-gallery-card kg-width-wide"><div class="kg-gallery-container"><div class="kg-gallery-row"><div class="kg-gallery-image"><img src="https://example.org/wp-content/uploads/2021/01/landscape.jpg" width="1000" height="667" loading="lazy" alt></div><div class="kg-gallery-image"><img src="https://example.org/wp-content/uploads/2020/12/portrait.jpg" width="1000" height="750" loading="lazy" alt></div></div></div></figure>'
        );
    });

    it('Outputs unchanged HTML is `rawHtml` option is set', async function () {
        const html = `<p style="font-weight: 400;">Hello</p><img data-src="https://example.com/image.jpg" />`;

        const processed = await processor.processContent({html, options: {rawHtml: true}});

        assert.equal(
            processed,
            '<!--kg-card-begin: html--><p style="font-weight: 400;">Hello</p><img data-src="https://example.com/image.jpg" /><!--kg-card-end: html-->'
        );
    });

    it('Adds a <code> tag to syntax highlighted code', async function () {
        const html = `<pre class="wp-block-syntaxhighlighter-code">config:
  color:
    green:
      sage: true</pre>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<pre class="wp-block-syntaxhighlighter-code"><code>config:\n' +
                '  color:\n' +
                '    green:\n' +
                '      sage: true</code></pre>'
        );
    });

    it('Does not add a <code> tag to syntax highlighted code', async function () {
        const html = `<pre class="wp-block-syntaxhighlighter-code"><code>config:
  color:
    green:
      sage: true</code></pre>`;

        const processed = await processor.processContent({html});

        assert.equal(
            processed,
            '<pre class="wp-block-syntaxhighlighter-code"><code>config:\n' +
                '  color:\n' +
                '    green:\n' +
                '      sage: true</code></pre>'
        );
    });

    it('Can remove bold and italic tags from headings', async function () {
        const html =
            '<h1><strong>Bold Heading</strong></h1><h2><b>Also Bold</b></h2><h3><em>Italic Heading</em></h3><h4><i>Also Italic</i></h4>';

        const processed = await processor.processContent({html});

        assert.equal(processed, '<h1>Bold Heading</h1><h2>Also Bold</h2><h3>Italic Heading</h3><h4>Also Italic</h4>');
    });
});

describe('Process shortcodes', function () {
    it('Convert convert a caption shortcode to a WP image figure', async function () {
        let html =
            'Hello [caption id="attachment_6" align="alignright" width="300"]<img src="http://example.com/wp-content/uploads/2010/07/image.jpg" alt="Image of a thing" title="The Great Image" width="300" height="205" class="size-medium wp-image-6" />[/caption] World';

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(
            convertedHtml,
            'Hello <figure class="kg-card kg-image-card"><img src="http://example.com/wp-content/uploads/2010/07/image.jpg" class="kg-image" alt="Image of a thing" loading="lazy" title="The Great Image" width="300" height="205"></figure> World'
        );
    });

    it('Convert convert a caption shortcode with text to a WP image figure', async function () {
        let html =
            'Hello [caption id="attachment_6" align="alignright" width="300"]<img src="http://example.com/wp-content/uploads/2010/07/image.jpg" alt="Image of a thing" title="The Great Image" width="300" height="205" class="size-medium wp-image-6" /> The Great Image[/caption] World';

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(
            convertedHtml,
            'Hello <figure class="kg-card kg-image-card kg-card-hascaption"><img src="http://example.com/wp-content/uploads/2010/07/image.jpg" class="kg-image" alt="Image of a thing" loading="lazy" title="The Great Image" width="300" height="205"><figcaption>The Great Image</figcaption></figure> World'
        );
    });

    it('Will convert $ to entity in caption shortcode', async function () {
        let html = `[caption id="attachment_60523" align="aligncenter" width="680"]<a href="https://example.com/image.jpg"><img src="https://example.com/image.jpg" alt="Lorem ipsum &quot;dolor $$$&quot;" width="680" height="355" class="size-full wp-image-60523" /></a> Person Name[/caption]`;

        let options = {
            attachments: []
        };

        let convertedHtml = await processor.processShortcodes({html, options});

        assert.equal(
            convertedHtml,
            '<figure class="kg-card kg-image-card kg-card-hascaption"><img src="https://example.com/image.jpg" class="kg-image" alt="Lorem ipsum &quot;dolor &amp;#36;&amp;#36;&amp;#36;&quot;" loading="lazy" width="680" height="355"><figcaption>Person Name</figcaption></figure>'
        );
    });

    it('Can convert vc_separator to <hr>', async function () {
        let html = 'Hello[vc_separator]World';

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(convertedHtml, 'Hello<hr>World');
    });

    it('Can convert vc_btn to WP button element', async function () {
        let html =
            '[vc_btn title="Read more 1" shape="square" color="black" align="center" link="https%3A%2F%2Fexample.com"] [vc_btn title="Read more 2" shape="square" color="black" align="center" link="https://example.com"] [vc_btn title="Read more 3" shape="square" color="black" align="center" link="url:https%3A%2F%2Fexample.com"]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.ok(
            convertedHtml.includes(
                '<div class="wp-block-buttons"><div class="wp-block-button"><a class="wp-block-button__link" href="https://example.com">Read more 1</a></div></div>'
            )
        );
        assert.ok(
            convertedHtml.includes(
                '<div class="wp-block-buttons"><div class="wp-block-button"><a class="wp-block-button__link" href="https://example.com">Read more 2</a></div></div>'
            )
        );
        assert.ok(
            convertedHtml.includes(
                '<div class="wp-block-buttons"><div class="wp-block-button"><a class="wp-block-button__link" href="https://example.com">Read more 3</a></div></div>'
            )
        );
    });

    it('Can unwrap common layout shortcodes', async function () {
        let html =
            'Hello [vc_row][vc_column][vc_column_text]Lorem[/vc_column_text][/vc_column][vc_column][vc_column_text]Ipsum[/vc_column_text][/vc_column][/vc_row] World';

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(convertedHtml, 'Hello Lorem  Ipsum    World');
    });

    it('Can remove gravityform shortcodes', async function () {
        let html =
            'Hello [gravityform id="1" title="false" description="false" ajax="true" tabindex="49" field_values="check=First Choice,Second Choice"] World [gravityform id="1" title="false" description="false" ajax="true" tabindex="49" field_values="check=First Choice,Second Choice"/]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(convertedHtml, 'Hello  World ');
    });

    it('Can remove Divi section shortcodes', async function () {
        let html = '<p>[et_pb_section]My text here[/et_pb_section]</p>';

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(convertedHtml, '<p>My text here </p>');
    });

    it('Can remove tested Divi shortcodes', async function () {
        let html =
            '<p>[et_pb_section][et_pb_column][et_pb_row]Row 1[/et_pb_row][et_pb_row]Row 2[/et_pb_row][/et_pb_column][/et_pb_section]</p>';

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(convertedHtml, '<p>Row 1 Row 2   </p>');
    });

    it('Can handle Divi text shortcodes', async function () {
        let html = '<p>[et_pb_text]@ET-DC@abcd1234==@[/et_pb_text][et_pb_text]Hello[/et_pb_text]</p>';

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(convertedHtml, '<p> Hello</p>');
    });

    it('Can handle Divi image shortcodes', async function () {
        let html =
            '<p>Hello</p>[et_pb_image src="https://example.com/path/to/image.jpg" alt="Scenic View" title_text="View of a landscape"][/et_pb_image]<p>World</p>';

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(
            convertedHtml,
            '<p>Hello</p><figure class="kg-card kg-image-card kg-card-hascaption"><img src="https://example.com/path/to/image.jpg" class="kg-image" alt="Scenic View" loading="lazy"><figcaption>View of a landscape</figcaption></figure><p>World</p>'
        );
    });

    it('Can handle Divi divider shortcodes', async function () {
        let html = '<p>Hello</p>[et_pb_divider ][/et_pb_divider]<p>World</p>';

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(convertedHtml, '<p>Hello</p><hr><p>World</p>');
    });

    it('Can handle advanced_iframe shortcodes', async function () {
        let html = '[advanced_iframe frameborder="0" height="200" scrolling="no" src="https://example.com?e=123456"]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(
            convertedHtml,
            '<iframe src="https://example.com?e=123456" height="200" style="border:0; width: 100%;" loading="lazy"></iframe>'
        );
    });

    it('Can handle code shortcodes', async function () {
        let html = `[code]

const hello () => {
  return new MyClass();
}

[/code]`;

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(
            convertedHtml,
            '<figure><pre class=""><code>const hello () => {\n' +
                '  return new MyClass();\n' +
                '}</code></pre></figure>'
        );
    });

    it('Can handle sourcecode shortcodes', async function () {
        let html = `[sourcecode]

const hello () => {
  return new MyClass();
}

[/sourcecode]`;

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(
            convertedHtml,
            '<figure><pre class=""><code>const hello () => {\n' +
                '  return new MyClass();\n' +
                '}</code></pre></figure>'
        );
    });

    it('Can handle sourcecode shortcodes with language & title', async function () {
        let html = `[sourcecode language="js" title="My method"]

const hello () => {
  return new MyClass();
}

[/sourcecode]`;

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(
            convertedHtml,
            '<figure><pre class="language-js"><code>const hello () => {\n' +
                '  return new MyClass();\n' +
                '}</code></pre><figcaption>My method</figcaption></figure>'
        );
    });

    it('Can handle audio shortcodes', async function () {
        let html = `[audio mp3="/path/to/file.mp3" wav="/path/to/file.wav"][/audio] [audio ogg="/path/to/file.ogg"]`;

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(
            convertedHtml,
            '<!--kg-card-begin: html--><audio controls src="/path/to/file.mp3" preload="metadata"></audio><!--kg-card-end: html--> <!--kg-card-begin: html--><audio controls src="/path/to/file.ogg" preload="metadata"></audio><!--kg-card-end: html-->'
        );
    });

    it('Can handle gallery shortcodes', async function () {
        let html = `[gallery ids="1,2,3,4,5,6,7,8,9,10,11,12" columns="4" size="full"]`;

        let options = {
            attachments: [
                {
                    id: '1',
                    url: 'https://example.com.com/wp-content/uploads/2025/02/24/1.jpg',
                    description: null,
                    alt: 'Image 123 alt text',
                    width: 1200,
                    height: 800
                },
                {
                    id: '2',
                    url: 'https://example.com.com/wp-content/uploads/2025/02/24/2.jpg',
                    description: null,
                    alt: '',
                    width: 1200,
                    height: 800
                },
                {
                    id: '3',
                    url: 'https://example.com.com/wp-content/uploads/2025/02/24/3.jpg',
                    description: null,
                    alt: '',
                    width: 1200,
                    height: 800
                },
                {
                    id: '4',
                    url: 'https://example.com.com/wp-content/uploads/2025/02/24/4.jpg',
                    description: null,
                    alt: '',
                    width: 1200,
                    height: 800
                },
                {
                    id: '5',
                    url: 'https://example.com.com/wp-content/uploads/2025/02/24/5.jpg',
                    description: null,
                    alt: '',
                    width: 1200,
                    height: 800
                },
                {
                    id: '6',
                    url: 'https://example.com.com/wp-content/uploads/2025/02/24/6.jpg',
                    description: null,
                    alt: '',
                    width: 1200,
                    height: 800
                },
                {
                    id: '7',
                    url: 'https://example.com.com/wp-content/uploads/2025/02/24/7.jpg',
                    description: null,
                    alt: '',
                    width: 1200,
                    height: 800
                },
                {
                    id: '8',
                    url: 'https://example.com.com/wp-content/uploads/2025/02/24/8.jpg',
                    description: null,
                    alt: '',
                    width: 1200,
                    height: 800
                },
                {
                    id: '9',
                    url: 'https://example.com.com/wp-content/uploads/2025/02/24/9.jpg',
                    description: null,
                    alt: '',
                    width: 1200,
                    height: 800
                },
                {
                    id: '10',
                    url: 'https://example.com.com/wp-content/uploads/2025/02/24/10.jpg',
                    description: null,
                    alt: '',
                    width: 1200,
                    height: 800
                },
                {
                    id: '11',
                    url: 'https://example.com.com/wp-content/uploads/2025/02/24/11.jpg',
                    description: null,
                    alt: '',
                    width: 1200,
                    height: 800
                },
                {
                    id: '12',
                    url: 'https://example.com.com/wp-content/uploads/2025/02/24/12.jpg',
                    description: null,
                    alt: '',
                    width: 1200,
                    height: 800
                }
            ]
        };

        let convertedHtml = await processor.processShortcodes({html, options});

        assert.equal(
            convertedHtml,
            '<figure class="kg-card kg-gallery-card kg-width-wide"><div class="kg-gallery-container"><div class="kg-gallery-row"><div class="kg-gallery-image"><img src="https://example.com.com/wp-content/uploads/2025/02/24/1.jpg" width="1200" height="800" loading="lazy" alt="Image 123 alt text"></div><div class="kg-gallery-image"><img src="https://example.com.com/wp-content/uploads/2025/02/24/2.jpg" width="1200" height="800" loading="lazy" alt></div><div class="kg-gallery-image"><img src="https://example.com.com/wp-content/uploads/2025/02/24/3.jpg" width="1200" height="800" loading="lazy" alt></div></div><div class="kg-gallery-row"><div class="kg-gallery-image"><img src="https://example.com.com/wp-content/uploads/2025/02/24/4.jpg" width="1200" height="800" loading="lazy" alt></div><div class="kg-gallery-image"><img src="https://example.com.com/wp-content/uploads/2025/02/24/5.jpg" width="1200" height="800" loading="lazy" alt></div><div class="kg-gallery-image"><img src="https://example.com.com/wp-content/uploads/2025/02/24/6.jpg" width="1200" height="800" loading="lazy" alt></div></div><div class="kg-gallery-row"><div class="kg-gallery-image"><img src="https://example.com.com/wp-content/uploads/2025/02/24/7.jpg" width="1200" height="800" loading="lazy" alt></div><div class="kg-gallery-image"><img src="https://example.com.com/wp-content/uploads/2025/02/24/8.jpg" width="1200" height="800" loading="lazy" alt></div><div class="kg-gallery-image"><img src="https://example.com.com/wp-content/uploads/2025/02/24/9.jpg" width="1200" height="800" loading="lazy" alt></div></div></div></figure><figure class="kg-card kg-gallery-card kg-width-wide"><div class="kg-gallery-container"><div class="kg-gallery-row"><div class="kg-gallery-image"><img src="https://example.com.com/wp-content/uploads/2025/02/24/10.jpg" width="1200" height="800" loading="lazy" alt></div><div class="kg-gallery-image"><img src="https://example.com.com/wp-content/uploads/2025/02/24/11.jpg" width="1200" height="800" loading="lazy" alt></div><div class="kg-gallery-image"><img src="https://example.com.com/wp-content/uploads/2025/02/24/12.jpg" width="1200" height="800" loading="lazy" alt></div></div></div></figure>'
        );
    });

    it('Will skip gallery shortcodes if no attachments avaliable', async function () {
        let html = `[gallery ids="123,234,345,456" columns="4" size="full"]`;

        let options = {
            attachments: []
        };

        let convertedHtml = await processor.processShortcodes({html, options});

        assert.equal(convertedHtml, '[gallery ids="123,234,345,456" columns="4" size="full"]');
    });

    it('Can convert youtube shortcode to iframe', async function () {
        let html = 'Hello [youtube id="dQw4w9WgXcQ"] World';

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(
            convertedHtml,
            'Hello <iframe loading="lazy" title="" width="160" height="90" src="https://www.youtube.com/embed/dQw4w9WgXcQ?feature=oembed" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen=""></iframe> World'
        );
    });

    it('Can convert button shortcode to Ghost button', async function () {
        let html =
            '[button href="https://example.com/story" primary="true" centered="true" newwindow="true"]<em><strong>Read the full story on Studio Notes</strong></em>[/button]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(
            convertedHtml,
            '<div class="kg-card kg-button-card kg-align-center"><a href="https://example.com/story" class="kg-btn kg-btn-accent"><em><strong>Read the full story on Studio Notes</strong></em></a></div>'
        );
    });

    it('Can convert button shortcode without centered', async function () {
        let html = '[button href="https://example.com/story"]Click here[/button]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(
            convertedHtml,
            '<div class="kg-card kg-button-card kg-align-left"><a href="https://example.com/story" class="kg-btn kg-btn-accent">Click here</a></div>'
        );
    });

    it('Can handle button shortcode with no href', async function () {
        let html = '[button]Click here[/button]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(convertedHtml, 'Click here');
    });

    it('Can handle youtube shortcode with no id', async function () {
        let html = 'Hello [youtube] World';

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(convertedHtml, 'Hello  World');
    });

    it('Can convert embed shortcode with youtu.be URL to iframe', async function () {
        let html = '[embed]https://youtu.be/dQw4w9WgXcQ[/embed]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(
            convertedHtml,
            '<figure class="kg-card kg-embed-card"><iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ?feature=oembed" width="160" height="90" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></figure>'
        );
    });

    it('Can convert embed shortcode with youtube.com URL to iframe', async function () {
        let html = '[embed]https://www.youtube.com/watch?v=dQw4w9WgXcQ[/embed]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(
            convertedHtml,
            '<figure class="kg-card kg-embed-card"><iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ?feature=oembed" width="160" height="90" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></figure>'
        );
    });

    it('Leaves embed shortcode content as-is for non-YouTube URLs', async function () {
        let html = '[embed]https://example.com/some-page[/embed]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(convertedHtml, 'https://example.com/some-page');
    });

    it('Can convert embed shortcode with Vimeo URL', async function () {
        let html = '[embed]https://vimeo.com/123456789[/embed]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.ok(convertedHtml.includes('player.vimeo.com/video/123456789'));
        assert.ok(convertedHtml.includes('<figure class="kg-card kg-embed-card">'));
    });

    it('Can convert embed shortcode with Spotify URL', async function () {
        let html = '[embed]https://open.spotify.com/track/4PTG3Z6ehGkBFwjybzWkR8[/embed]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.ok(convertedHtml.includes('open.spotify.com/embed/track/4PTG3Z6ehGkBFwjybzWkR8'));
        assert.ok(convertedHtml.includes('<figure class="kg-card kg-embed-card">'));
    });

    it('Can convert embed shortcode with Twitter URL', async function () {
        let html = '[embed]https://twitter.com/user/status/1234567890[/embed]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.ok(convertedHtml.includes('twitter-tweet'));
        assert.ok(convertedHtml.includes('<!--kg-card-begin: embed-->'));
    });
});

describe('processUnknownEmbedShortcodes (catch-all)', function () {
    it('Converts unknown shortcode with YouTube URL as content', async function () {
        let html = '[myvideo]https://www.youtube.com/watch?v=dQw4w9WgXcQ[/myvideo]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.ok(convertedHtml.includes('youtube.com/embed/dQw4w9WgXcQ'));
        assert.ok(convertedHtml.includes('<figure class="kg-card kg-embed-card">'));
    });

    it('Converts unknown shortcode with Vimeo URL as content', async function () {
        let html = '[wp_video]https://vimeo.com/987654321[/wp_video]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.ok(convertedHtml.includes('player.vimeo.com/video/987654321'));
        assert.ok(convertedHtml.includes('<figure class="kg-card kg-embed-card">'));
    });

    it('Converts unknown shortcode with YouTube embed URL in attribute', async function () {
        let html = '[video_embed url="https://www.youtube.com/embed/dQw4w9WgXcQ"]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.ok(convertedHtml.includes('youtube.com/embed/dQw4w9WgXcQ'));
        assert.ok(convertedHtml.includes('<figure class="kg-card kg-embed-card">'));
    });

    it('Converts unknown shortcode with YouTube URL in any attribute name', async function () {
        let html = '[myshortcode video="https://www.youtube.com/watch?v=abc123" autoplay="false"]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.ok(convertedHtml.includes('youtube.com/embed/abc123'));
        assert.ok(convertedHtml.includes('<figure class="kg-card kg-embed-card">'));
    });

    it('Converts unknown shortcode with unquoted URL attribute', async function () {
        let html = '[yt_player src=https://youtu.be/dQw4w9WgXcQ responsive=true]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.ok(convertedHtml.includes('youtube.com/embed/dQw4w9WgXcQ'));
        assert.ok(convertedHtml.includes('<figure class="kg-card kg-embed-card">'));
    });

    it('Does NOT convert unknown shortcode with mixed text content containing a URL', async function () {
        let html = '[callout]Check out this video https://www.youtube.com/watch?v=dQw4w9WgXcQ and subscribe[/callout]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.ok(!convertedHtml.includes('<figure class="kg-card kg-embed-card">'));
        assert.ok(convertedHtml.includes('[callout]'));
    });

    it('Converts unknown shortcode with Instagram URL', async function () {
        let html = '[ig_embed]https://www.instagram.com/p/CxYz123AbC/[/ig_embed]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.ok(convertedHtml.includes('instagram.com/p/CxYz123AbC/'));
        assert.ok(convertedHtml.includes('<blockquote'));
        assert.ok(convertedHtml.includes('instagram.com/embed.js'));
    });

    it('Converts unknown shortcode with Bluesky URL', async function () {
        let html = '[social_embed]https://bsky.app/profile/user.bsky.social/post/3abc123def[/social_embed]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.ok(convertedHtml.includes('bsky.app/profile/user.bsky.social/post/3abc123def'));
        assert.ok(convertedHtml.includes('<blockquote>'));
    });

    it('Converts unknown shortcode with TikTok URL', async function () {
        let html = '[tiktok_video]https://www.tiktok.com/@user/video/7123456789012345678[/tiktok_video]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.ok(convertedHtml.includes('tiktok.com/@user/video/7123456789012345678'));
        assert.ok(convertedHtml.includes('<blockquote>'));
    });

    it('Converts unknown shortcode with Dailymotion URL', async function () {
        let html = '[dm_video]https://www.dailymotion.com/video/x7tgad[/dm_video]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.ok(convertedHtml.includes('dailymotion.com/embed/video/x7tgad'));
        assert.ok(convertedHtml.includes('<figure class="kg-card kg-embed-card">'));
    });

    it('Converts unknown shortcode with SoundCloud URL', async function () {
        let html = '[sc_player]https://soundcloud.com/artist-name/track-name[/sc_player]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.ok(convertedHtml.includes('soundcloud.com/artist-name/track-name'));
        assert.ok(convertedHtml.includes('<iframe'));
    });

    it('Leaves unknown shortcode with non-embed URL as-is', async function () {
        let html = '[my_shortcode]https://example.com/some-page[/my_shortcode]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(convertedHtml, '[my_shortcode]https://example.com/some-page[/my_shortcode]');
    });

    it('Leaves unknown shortcode with non-URL content as-is', async function () {
        let html = '[notice]This is a simple notice box[/notice]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.equal(convertedHtml, '[notice]This is a simple notice box[/notice]');
    });

    it('Handles multiple unknown embed shortcodes in one HTML string', async function () {
        let html =
            '<p>Video 1:</p>[vid1]https://youtu.be/abc123[/vid1]<p>Video 2:</p>[vid2]https://vimeo.com/456789[/vid2]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.ok(convertedHtml.includes('youtube.com/embed/abc123'));
        assert.ok(convertedHtml.includes('player.vimeo.com/video/456789'));
    });

    it('Converts self-closing shortcode with positional URL', async function () {
        let html = '[video_player https://www.youtube.com/watch?v=test123]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.ok(convertedHtml.includes('youtube.com/embed/test123'));
        assert.ok(convertedHtml.includes('<figure class="kg-card kg-embed-card">'));
    });

    it('Converts X.com (new Twitter) URL in unknown shortcode', async function () {
        let html = '[tweet_embed]https://x.com/user/status/9876543210[/tweet_embed]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.ok(convertedHtml.includes('twitter-tweet'));
        assert.ok(convertedHtml.includes('x.com/user/status/9876543210'));
    });

    it('Converts Spotify embed URL format', async function () {
        let html = '[music]https://open.spotify.com/embed/album/1DFixLWuPkv3KT3TnV35m3[/music]';

        let convertedHtml = await processor.processShortcodes({html});

        assert.ok(convertedHtml.includes('open.spotify.com/embed/album/1DFixLWuPkv3KT3TnV35m3'));
        assert.ok(convertedHtml.includes('<figure class="kg-card kg-embed-card">'));
    });

    it('Known [youtube] shortcode is handled by its own handler, not the catch-all', async function () {
        let html = '[youtube id="dQw4w9WgXcQ"]';

        let convertedHtml = await processor.processShortcodes({html});

        // The known handler produces a bare iframe with loading="lazy" and referrerpolicy attrs
        // The catch-all would produce a <figure class="kg-card kg-embed-card"> wrapper
        assert.ok(convertedHtml.includes('loading="lazy"'), 'Should have loading="lazy" from known handler');
        assert.ok(
            convertedHtml.includes('referrerpolicy="strict-origin-when-cross-origin"'),
            'Should have referrerpolicy from known handler'
        );
        assert.ok(
            !convertedHtml.includes('<figure class="kg-card kg-embed-card">'),
            'Should NOT have kg-embed-card wrapper from catch-all'
        );
    });

    it('Known [embed] shortcode is handled by its own handler, not the catch-all', async function () {
        let html = '[embed]https://youtu.be/dQw4w9WgXcQ[/embed]';

        let convertedHtml = await processor.processShortcodes({html});

        // The known [embed] handler uses matchEmbedUrl which produces the figure wrapper
        assert.ok(convertedHtml.includes('<figure class="kg-card kg-embed-card">'));
        assert.ok(convertedHtml.includes('youtube.com/embed/dQw4w9WgXcQ'));
        // Verify shortcode is fully consumed (no leftover [embed] tags)
        assert.ok(!convertedHtml.includes('[embed]'));
        assert.ok(!convertedHtml.includes('[/embed]'));
    });

    it('Known [audio] shortcode is not affected by catch-all', async function () {
        let html = '[audio mp3="https://example.com/podcast.mp3"]';

        let convertedHtml = await processor.processShortcodes({html});

        // Should be handled by the known audio handler, producing an <audio> element
        assert.ok(convertedHtml.includes('<audio'));
        assert.ok(convertedHtml.includes('podcast.mp3'));
        assert.ok(!convertedHtml.includes('<figure class="kg-card kg-embed-card">'));
    });
});

describe('wpCDNToLocal', function () {
    it('Does not amend non-CDN URLs', function () {
        const updated = processor.wpCDNToLocal('http://test.com/image.jpg?this-should=stay&and=this');
        assert.equal(updated, 'http://test.com/image.jpg?this-should=stay&and=this');
    });

    it('Updated simple CDN URL', function () {
        const updated = processor.wpCDNToLocal(
            'https://i0.wp.com/example.com/wp-content/uploads/2021/02photo.jpg?resize=200%2C300&amp;ssl=1'
        );
        assert.equal(updated, 'https://example.com/wp-content/uploads/2021/02photo.jpg');
    });

    it('Updated long & subdirectory CDN URL', function () {
        const updated = processor.wpCDNToLocal(
            'https://i0.wp.com/this-is-a-long-one.com/subdir/wp-content/uploads/2021/02photo.jpg?resize=200%2C300&amp;ssl=1'
        );
        assert.equal(updated, 'https://this-is-a-long-one.com/subdir/wp-content/uploads/2021/02photo.jpg');
    });
});

describe('Co-Authors Plus multi-author support', function () {
    it('processCoAuthors extracts authors from wp:term with author taxonomy', function () {
        const wpTerms = [
            [{id: 1, name: 'Category', slug: 'category', taxonomy: 'category'}],
            [
                {
                    id: 100,
                    name: 'Alice Smith',
                    slug: 'alice-smith',
                    taxonomy: 'author',
                    link: 'https://example.com/author/alice-smith'
                },
                {
                    id: 101,
                    name: 'Bob Jones',
                    slug: 'bob-jones',
                    taxonomy: 'author',
                    link: 'https://example.com/author/bob-jones'
                }
            ]
        ];

        const coAuthors = processor.processCoAuthors(wpTerms, []);

        assert.equal(coAuthors.length, 2);
        assert.equal(coAuthors[0].data.slug, 'alice-smith');
        assert.equal(coAuthors[0].data.name, 'Alice Smith');
        assert.equal(coAuthors[1].data.slug, 'bob-jones');
        assert.equal(coAuthors[1].data.name, 'Bob Jones');
    });

    it('processCoAuthors returns empty array when no author taxonomy terms', function () {
        const wpTerms = [
            [{id: 1, name: 'Category', slug: 'category', taxonomy: 'category'}],
            [{id: 2, name: 'Tag', slug: 'tag', taxonomy: 'post_tag'}]
        ];

        const coAuthors = processor.processCoAuthors(wpTerms, []);

        assert.equal(coAuthors.length, 0);
    });

    it('processCoAuthors deduplicates authors by slug', function () {
        const wpTerms = [
            [
                {
                    id: 100,
                    name: 'Alice Smith',
                    slug: 'alice-smith',
                    taxonomy: 'author',
                    link: 'https://example.com/author/alice-smith'
                },
                {
                    id: 100,
                    name: 'Alice Smith',
                    slug: 'alice-smith',
                    taxonomy: 'author',
                    link: 'https://example.com/author/alice-smith'
                },
                {
                    id: 101,
                    name: 'Bob Jones',
                    slug: 'bob-jones',
                    taxonomy: 'author',
                    link: 'https://example.com/author/bob-jones'
                }
            ]
        ];

        const coAuthors = processor.processCoAuthors(wpTerms, []);

        assert.equal(coAuthors.length, 2);
    });

    it('processCoAuthors uses user data when available', function () {
        const wpTerms = [
            [
                {
                    id: 100,
                    name: 'Alice Smith',
                    slug: 'alice-smith',
                    taxonomy: 'author',
                    link: 'https://example.com/author/alice-smith'
                }
            ]
        ];

        const users = [
            {
                url: 'https://example.com/author/alice-smith',
                data: {
                    id: 1,
                    slug: 'alice-smith',
                    name: 'Alice Smith',
                    email: 'alice@example.com',
                    bio: 'Full bio from users list'
                }
            }
        ];

        const coAuthors = processor.processCoAuthors(wpTerms, users);

        assert.equal(coAuthors.length, 1);
        assert.equal(coAuthors[0].data.email, 'alice@example.com');
        assert.equal(coAuthors[0].data.bio, 'Full bio from users list');
    });

    it('processPost uses authors array for multiple co-authors', async function () {
        const users: any[] = [];
        const options = {tags: true};

        const post = await processor.processPost(coAuthorsPostFixture, users, options);

        assert.equal(post.data.authors.length, 2);
        assert.equal(post.data.author, undefined);
        assert.equal(post.data.authors[0].data.slug, 'alice-smith');
        assert.equal(post.data.authors[0].data.name, 'Alice Smith');
        assert.equal(post.data.authors[1].data.slug, 'bob-jones');
        assert.equal(post.data.authors[1].data.name, 'Bob Jones');
    });

    it('processPost uses author field for single co-author', async function () {
        const users: any[] = [];
        const options = {tags: true};

        const post = await processor.processPost(singleCoAuthorPostFixture, users, options);

        assert.equal(post.data.authors, undefined);
        assert.ok(typeof post.data.author === 'object' && post.data.author !== null);
        assert.equal(post.data.author.data.slug, 'bob-jones');
        assert.equal(post.data.author.data.name, 'Bob Jones');
    });

    it('processPost falls back to standard author when no co-authors', async function () {
        const users = [
            {
                url: 'https://mysite.com/team/guest-writer',
                data: {
                    id: 29,
                    slug: 'guest-writer',
                    name: 'Guest Writer'
                }
            }
        ];
        const options = {tags: true, featureImage: 'featuredmedia'};

        const post = await processor.processPost(singlePostFixture, users, options);

        assert.equal(post.data.authors, undefined);
        assert.ok(typeof post.data.author === 'object' && post.data.author !== null);
        assert.equal(post.data.author.data.slug, 'guest-writer');
    });
});
