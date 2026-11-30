import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import path from 'node:path';
import {promises as fs} from 'node:fs';
import {xmlUtils} from '@tryghost/mg-utils';
import process from './helpers.js';
import {processWPMeta} from '../lib/process.js';
import {readFileOrFolder} from './helpers.js';

const __dirname = new URL('../../src/test/', import.meta.url).pathname;

const readSync = async (name: string) => {
    let fixtureFileName = path.join(__dirname, './', 'fixtures', name);
    return fs.readFile(fixtureFileName, {encoding: 'utf8'});
};

describe('Process', function () {
    it('Can get site URL from XML file', async function () {
        let ctx: any = {
            options: {}
        };
        const input = await readSync('sample.xml');
        await process.all(input, ctx);

        assert.deepEqual(ctx.options.url, 'https://example.com');
    });

    it('Can convert a single published post', async function () {
        let ctx: any = {
            options: {
                drafts: true,
                pages: true,
                posts: true
            }
        };
        const input = await readSync('sample.xml');
        const processed = await process.all(input, ctx);

        const post = processed.posts[1];

        assert.ok(typeof post === 'object' && post !== null);
        assert.deepEqual(post.url, 'https://example.com/blog/basic-post.html');

        const data = post.data;

        assert.ok(typeof data === 'object' && data !== null);
        assert.deepEqual(data.slug, 'basic-post');
        assert.deepEqual(data.title, 'Basic Post');
        assert.deepEqual(data.comment_id, '4');
        assert.deepEqual(data.status, 'published');
        assert.deepEqual(data.published_at, new Date('2013-06-07T03:00:44.000Z'));
        assert.deepEqual(data.created_at, new Date('2013-06-07T03:00:44.000Z'));
        assert.deepEqual(data.updated_at, new Date('2013-06-07T03:00:44.000Z'));
        assert.deepEqual(
            data.feature_image,
            'https://images.unsplash.com/photo-1601276861758-2d9c5ca69a17?ixlib=rb-1.2.1&ixid=eyJhcHBfaWQiOjEyMDd9&auto=format&fit=crop&w=1268&q=80'
        );
        assert.deepEqual(data.type, 'post');
        // We're not testing `data.html` output here. That happens in @tryghost/mg-wp-api

        const tags = data.tags;

        assert.equal(tags.length, 5);
        assert.deepEqual(tags[0].url, '/tag/company-news');
        assert.deepEqual(tags[0].data.slug, 'company-news');
        assert.deepEqual(tags[0].data.name, 'Company News');
        assert.deepEqual(tags[1].url, '/tag/has-images');
        assert.deepEqual(tags[1].data.slug, 'has-images');
        assert.deepEqual(tags[1].data.name, 'Has Images');
        assert.deepEqual(tags[2].url, '/tag/programming');
        assert.deepEqual(tags[2].data.slug, 'programming');
        assert.deepEqual(tags[2].data.name, 'Programming');
        assert.deepEqual(tags[3].url, 'migrator-added-tag');
        assert.deepEqual(tags[3].data.slug, 'hash-wp');
        assert.deepEqual(tags[3].data.name, '#wp');
        assert.deepEqual(tags[4].url, 'migrator-added-tag-post');
        assert.deepEqual(tags[4].data.slug, 'hash-wp-post');
        assert.deepEqual(tags[4].data.name, '#wp-post');

        const author = data.author;

        assert.ok(typeof author === 'object' && author !== null);
        assert.deepEqual(author.url, 'hermione-example-com');
        assert.deepEqual(author.data.slug, 'hermione-example-com');
        assert.deepEqual(author.data.name, 'Hermione Granger');
        assert.deepEqual(author.data.email, 'hermione@example.com');
    });

    it('Can convert a single draft post', async function () {
        let ctx: any = {
            options: {
                drafts: true,
                pages: true,
                posts: true
            }
        };
        const input = await readSync('sample.xml');
        const processed = await process.all(input, ctx);

        const post = processed.posts[0];

        assert.ok(typeof post === 'object' && post !== null);
        assert.deepEqual(post.url, 'https://example.com/draft-post');

        const data = post.data;

        assert.ok(typeof data === 'object' && data !== null);
        assert.deepEqual(data.slug, 'draft-post');
        assert.deepEqual(data.title, 'Draft Post');
        assert.deepEqual(data.status, 'draft');
        assert.deepEqual(data.published_at, new Date('2013-11-02T23:02:32.000Z'));
        assert.deepEqual(data.created_at, new Date('2013-11-02T23:02:32.000Z'));
        assert.deepEqual(data.updated_at, new Date('2013-11-02T23:02:32.000Z'));
        assert.ok(!data.feature_image);
        assert.deepEqual(data.type, 'post');
        // We're not testing `data.html` output here. That happens in @tryghost/mg-wp-api

        const tags = data.tags;

        assert.equal(tags.length, 4);
        assert.deepEqual(tags[0].url, '/tag/company-news');
        assert.deepEqual(tags[0].data.slug, 'company-news');
        assert.deepEqual(tags[0].data.name, 'Company News');
        assert.deepEqual(tags[1].url, '/tag/programming');
        assert.deepEqual(tags[1].data.slug, 'programming');
        assert.deepEqual(tags[1].data.name, 'Programming');
        assert.deepEqual(tags[2].url, 'migrator-added-tag');
        assert.deepEqual(tags[2].data.slug, 'hash-wp');
        assert.deepEqual(tags[2].data.name, '#wp');
        assert.deepEqual(tags[3].url, 'migrator-added-tag-post');
        assert.deepEqual(tags[3].data.slug, 'hash-wp-post');
        assert.deepEqual(tags[3].data.name, '#wp-post');

        const author = data.author;

        assert.ok(typeof author === 'object' && author !== null);
        assert.deepEqual(author.url, 'harry-example-com');
        assert.deepEqual(author.data.slug, 'harry-example-com');
        assert.deepEqual(author.data.name, 'Harry Potter');
        assert.deepEqual(author.data.email, 'harry@example.com');
    });

    it('Can convert a published page', async function () {
        let ctx: any = {
            options: {
                drafts: true,
                pages: true,
                posts: true
            }
        };
        const input = await readSync('sample.xml');
        const processed = await process.all(input, ctx);

        const page = processed.posts[3];

        assert.ok(typeof page === 'object' && page !== null);
        assert.deepEqual(page.url, 'https://example.com/services');

        const data = page.data;

        assert.ok(typeof data === 'object' && data !== null);
        assert.deepEqual(data.slug, 'services');
        assert.deepEqual(data.title, 'Services');
        assert.deepEqual(data.status, 'published');
        assert.deepEqual(data.published_at, new Date('2017-05-27T11:33:38.000Z'));
        assert.ok(!data.feature_image);
        assert.deepEqual(data.type, 'page');
        // We're not testing `data.html` output here. That happens in @tryghost/mg-wp-api

        const tags = data.tags;

        assert.equal(tags.length, 2);
        assert.deepEqual(tags[0].url, 'migrator-added-tag');
        assert.deepEqual(tags[0].data.slug, 'hash-wp');
        assert.deepEqual(tags[0].data.name, '#wp');
        assert.deepEqual(tags[1].url, 'migrator-added-tag-page');
        assert.deepEqual(tags[1].data.slug, 'hash-wp-page');
        assert.deepEqual(tags[1].data.name, '#wp-page');

        const author = data.author;

        assert.ok(typeof author === 'object' && author !== null);
        assert.deepEqual(author.url, 'migrator-added-author');
        assert.deepEqual(author.data.slug, 'migrator-added-author');
    });

    it('Can convert a custom post type', async function () {
        let ctx: any = {
            options: {
                drafts: false,
                pages: false,
                posts: true,
                cpt: ['customcpt']
            }
        };
        const input = await readSync('sample.xml');
        const processed = await process.all(input, ctx);

        const post = processed.posts[2];

        assert.ok(typeof post === 'object' && post !== null);
        assert.deepEqual(post.url, 'https://example.com/mycpt/amazing-article');

        const data = post.data;

        assert.ok(typeof data === 'object' && data !== null);
        assert.deepEqual(data.slug, 'amazing-article');
        assert.deepEqual(data.title, 'My CPT Post');
        assert.deepEqual(data.status, 'published');
        assert.deepEqual(data.published_at, new Date('2012-06-07T03:00:44.000Z'));
        assert.ok(!data.feature_image);
        assert.deepEqual(data.type, 'post');
        // We're not testing `data.html` output here. That happens in @tryghost/mg-wp-api

        const tags = data.tags;

        assert.equal(tags.length, 3);
        assert.deepEqual(tags[0].url, '/tag/has-images');
        assert.deepEqual(tags[0].data.slug, 'has-images');
        assert.deepEqual(tags[0].data.name, 'Has Images');
        assert.deepEqual(tags[1].url, 'migrator-added-tag');
        assert.deepEqual(tags[1].data.slug, 'hash-wp');
        assert.deepEqual(tags[1].data.name, '#wp');
        assert.deepEqual(tags[2].url, 'migrator-added-tag-customcpt');
        assert.deepEqual(tags[2].data.slug, 'hash-wp-customcpt');
        assert.deepEqual(tags[2].data.name, '#wp-customcpt');

        const author = data.author;

        assert.ok(typeof author === 'object' && author !== null);
        assert.deepEqual(author.url, 'hermione-example-com');
        assert.deepEqual(author.data.slug, 'hermione-example-com');
    });

    it('Can include custom taxonomy terms as tags', async function () {
        const categories = [
            {'@_domain': 'category', '@_nicename': 'company-news', '#text': 'Company News'},
            {'@_domain': 'post_tag', '@_nicename': 'programming', '#text': 'Programming'},
            {'@_domain': 'country', '@_nicename': 'czech-republic', '#text': 'Czech Republic'},
            {'@_domain': 'city', '@_nicename': 'prague', '#text': 'Prague'}
        ];

        const tags = process.processTags(categories, {tags: true, customTaxonomies: ['country']});
        const slugs = tags.map((t: any) => t.data.slug);

        assert.ok(slugs.includes('company-news'), 'should include category');
        assert.ok(slugs.includes('programming'), 'should include post_tag');
        assert.ok(slugs.includes('czech-republic'), 'should include custom taxonomy term');
        assert.ok(!slugs.includes('prague'), 'should not include taxonomy not in customTaxonomies');
    });

    it('Does not include custom taxonomy terms when customTaxonomies is not set', function () {
        const categories = [
            {'@_domain': 'category', '@_nicename': 'company-news', '#text': 'Company News'},
            {'@_domain': 'country', '@_nicename': 'czech-republic', '#text': 'Czech Republic'}
        ];

        const tags = process.processTags(categories, {tags: true});
        const slugs = tags.map((t: any) => t.data.slug);

        assert.ok(slugs.includes('company-news'), 'should include category');
        assert.ok(!slugs.includes('czech-republic'), 'should not include custom taxonomy when not configured');
    });

    it('Can include multiple custom taxonomies', function () {
        const categories = [
            {'@_domain': 'category', '@_nicename': 'news', '#text': 'News'},
            {'@_domain': 'country', '@_nicename': 'romania', '#text': 'Romania'},
            {'@_domain': 'city', '@_nicename': 'bucharest', '#text': 'Bucharest'}
        ];

        const tags = process.processTags(categories, {tags: true, customTaxonomies: ['country', 'city']});
        const slugs = tags.map((t: any) => t.data.slug);

        assert.equal(tags.length, 3);
        assert.ok(slugs.includes('news'));
        assert.ok(slugs.includes('romania'));
        assert.ok(slugs.includes('bucharest'));
    });

    it('Can extract featured image alt text and caption', async function () {
        let ctx: any = {
            options: {
                drafts: false,
                pages: false,
                posts: true
            }
        };
        const input = await readSync('sample-with-alt.xml');
        const processed = await process.all(input, ctx);

        const post = processed.posts[0];

        assert.ok(typeof post === 'object' && post !== null);
        assert.deepEqual(post.url, 'https://example.com/blog/post-with-featured-image-alt.html');

        const data = post.data;

        assert.ok(typeof data === 'object' && data !== null);
        assert.deepEqual(data.slug, 'post-with-featured-image-alt');
        assert.deepEqual(data.title, 'Post with Featured Image Alt Text');
        assert.deepEqual(data.feature_image, 'https://example.com/wp-content/uploads/2013/06/featured-image.jpg');
        assert.deepEqual(data.feature_image_alt, 'Sunset over mountains with orange and pink sky');
        assert.deepEqual(
            data.feature_image_caption,
            'A gorgeous sunset over the mountains with vibrant orange and pink colors.'
        );
    });

    it('Uses the attachment description as the feature image caption by default', async function () {
        let ctx: any = {
            options: {
                drafts: true,
                pages: true,
                posts: true
            }
        };
        const input = await readSync('feature-image-captions.xml');
        const processed = await process.all(input, ctx);

        const post = processed.posts[0];
        assert.deepEqual(post.data.slug, 'post-with-described-image');
        assert.deepEqual(post.data.feature_image, 'https://example.com/wp-content/uploads/2013/06/described-image.jpg');
        assert.deepEqual(post.data.feature_image_caption, 'The caption from the attachment description.');
    });

    it('Uses the attachment description as the feature image caption when featureImageCaption is true', async function () {
        let ctx: any = {
            options: {
                drafts: true,
                pages: true,
                posts: true,
                featureImageCaption: true
            }
        };
        const input = await readSync('feature-image-captions.xml');
        const processed = await process.all(input, ctx);

        const post = processed.posts[0];
        assert.deepEqual(post.data.feature_image_caption, 'The caption from the attachment description.');
    });

    it('Has no feature image caption when featureImageCaption is false', async function () {
        let ctx: any = {
            options: {
                drafts: true,
                pages: true,
                posts: true,
                featureImageCaption: false
            }
        };
        const input = await readSync('feature-image-captions.xml');
        const processed = await process.all(input, ctx);

        const post = processed.posts[0];
        // The image itself and its alt are unaffected by the flag
        assert.deepEqual(post.data.feature_image, 'https://example.com/wp-content/uploads/2013/06/described-image.jpg');
        assert.deepEqual(post.data.feature_image_caption, null);
    });

    it('Has no feature image caption when the attachment has no description', async function () {
        let ctx: any = {
            options: {
                drafts: true,
                pages: true,
                posts: true
            }
        };
        const input = await readSync('feature-image-captions.xml');
        const processed = await process.all(input, ctx);

        const post = processed.posts[1];
        assert.deepEqual(post.data.slug, 'post-with-title-only-image');
        // The attachment resolved, but its title is not used as a caption fallback
        assert.deepEqual(
            post.data.feature_image,
            'https://example.com/wp-content/uploads/2013/06/title-only-image.jpg'
        );
        assert.deepEqual(post.data.feature_image_caption, null);
    });

    it('Has no feature image caption when the post has no feature image', async function () {
        let ctx: any = {
            options: {
                drafts: true,
                pages: true,
                posts: true
            }
        };
        const input = await readSync('feature-image-captions.xml');
        const processed = await process.all(input, ctx);

        const post = processed.posts[2];
        assert.deepEqual(post.data.slug, 'post-without-featured-image');
        assert.deepEqual(post.data.feature_image, null);
        assert.deepEqual(post.data.feature_image_caption, null);
    });

    it('Can handle empty post slugs', async function () {
        let ctx: any = {
            options: {
                drafts: true,
                pages: true,
                posts: true,
                excerpt: false,
                excerptSelector: 'h2'
            }
        };
        const input = await readSync('sample-no-slug.xml');
        const processed = await process.all(input, ctx);

        assert.deepEqual(processed.posts[0].data.slug, 'draft-post');
        assert.deepEqual(processed.posts[1].data.slug, 'basic-post');
        assert.deepEqual(processed.posts[2].data.slug, 'another-post');
        assert.deepEqual(processed.posts[3].data.slug, 'services');
    });

    it('Can use excerpt selector and remove from content', async function () {
        let ctx: any = {
            options: {
                drafts: true,
                pages: true,
                posts: true,
                excerpt: false,
                excerptSelector: 'h2'
            }
        };
        const input = await readSync('sample.xml');
        const processed = await process.all(input, ctx);

        const post = processed.posts[1];

        assert.ok(typeof post === 'object' && post !== null);

        assert.ok(typeof post.data === 'object' && post.data !== null);
        assert.deepEqual(post.data.custom_excerpt, 'My excerpt in content');
        assert.ok(!post.data.html.includes('<h2>My excerpt in content</h2>'));
    });

    it('Can use excerpt from WordPress XML', async function () {
        let ctx: any = {
            options: {
                drafts: true,
                pages: true,
                posts: true,
                excerpt: true,
                excerptSelector: false
            }
        };
        const input = await readSync('sample.xml');
        const processed = await process.all(input, ctx);

        const post = processed.posts[1];

        assert.ok(typeof post === 'object' && post !== null);

        assert.ok(typeof post.data === 'object' && post.data !== null);
        assert.deepEqual(
            post.data.custom_excerpt,
            "We're not testing HTML output here. That happens in @tryghost/mg-wp-api"
        );
    });

    it('Does not filter posts by date of options not present', async function () {
        let ctx: any = {
            options: {
                tags: true,
                addTag: null,
                featureImage: 'featuredmedia',
                url: 'https://mysite.com/bloob',
                pages: false,
                posts: true,
                drafts: true
            }
        };

        const input = await readSync('sample.xml');
        const processed = await process.all(input, ctx);
        const posts = processed.posts;

        assert.equal(posts.length, 3);
    });

    it('Can filter by postsBefore', async function () {
        let ctx: any = {
            options: {
                tags: true,
                addTag: null,
                featureImage: 'featuredmedia',
                url: 'https://mysite.com/bloob',
                pages: false,
                posts: true,
                drafts: true,
                postsBefore: 'May 01 2013'
            }
        };

        const input = await readSync('sample.xml');
        const processed = await process.all(input, ctx);
        const posts = processed.posts;

        assert.equal(posts.length, 1);
        assert.deepEqual(posts[0].data.published_at, new Date('2012-06-07T03:00:44.000Z'));
    });

    it('Can filter by postsAfter', async function () {
        let ctx: any = {
            options: {
                tags: true,
                addTag: null,
                featureImage: 'featuredmedia',
                url: 'https://mysite.com/bloob',
                pages: false,
                posts: true,
                drafts: true,
                postsAfter: 'May 01 2013'
            }
        };

        const input = await readSync('sample.xml');
        const processed = await process.all(input, ctx);
        const posts = processed.posts;

        assert.equal(posts.length, 2);
        assert.deepEqual(posts[0].data.published_at, new Date('2013-11-02T23:02:32.000Z'));
        assert.deepEqual(posts[1].data.published_at, new Date('2013-06-07T03:00:44.000Z'));
    });

    it('Can filter by postsBefore and postsAfter', async function () {
        let ctx: any = {
            options: {
                tags: true,
                addTag: null,
                featureImage: 'featuredmedia',
                url: 'https://mysite.com/bloob',
                pages: false,
                posts: true,
                drafts: true,
                postsBefore: 'May 01 2013',
                postsAfter: 'May 01 2012'
            }
        };

        const input = await readSync('sample.xml');
        const processed = await process.all(input, ctx);
        const posts = processed.posts;

        assert.equal(posts.length, 1);
        assert.deepEqual(posts[0].data.published_at, new Date('2012-06-07T03:00:44.000Z'));
    });

    it('Can get posts only', async function () {
        let ctx: any = {
            options: {
                url: 'https://mysite.com/bloob',
                pages: false,
                posts: true,
                drafts: true
            }
        };

        const input = await readSync('sample.xml');
        const processed = await process.all(input, ctx);
        const posts = processed.posts;

        assert.equal(posts.length, 3);
    });

    it('Can get pages only', async function () {
        let ctx: any = {
            options: {
                url: 'https://mysite.com/bloob',
                pages: true,
                posts: false,
                drafts: true
            }
        };

        const input = await readSync('sample.xml');
        const processed = await process.all(input, ctx);
        const posts = processed.posts;

        assert.equal(posts.length, 1);
    });

    it('Can get CPT only', async function () {
        let ctx: any = {
            options: {
                url: 'https://mysite.com/bloob',
                pages: false,
                posts: false,
                cpt: ['customcpt'],
                drafts: true
            }
        };

        const input = await readSync('sample.xml');
        const processed = await process.all(input, ctx);
        const posts = processed.posts;

        assert.equal(posts.length, 1);
    });

    it('Can process a folder of multiple XML files', async function () {
        let ctx: any = {
            options: {
                drafts: true,
                pages: true,
                posts: true
            }
        };

        const input = await readFileOrFolder(path.join(__dirname, 'fixtures', 'multiple'));
        const processed = await process.all(input, ctx);

        // 3 posts from posts-only.xml + 1 page from pages-only.xml
        // (the customcpt item and the attachment are excluded)
        assert.equal(processed.posts.length, 4);

        const types = processed.posts.map((post: any) => post.wpPostType);
        assert.equal(types.filter((type: any) => type === 'post').length, 3);
        assert.equal(types.filter((type: any) => type === 'page').length, 1);

        // Authors appear in both posts-only.xml and pages-only.xml,
        // and are deduplicated by login when merging
        assert.equal(processed.users.length, 2);
        const userSlugs = processed.users.map((user: any) => user.data.slug);
        assert.ok(userSlugs.includes('hermione-example-com'));
        assert.ok(userSlugs.includes('harry-example-com'));

        // The site URL is read from the merged channel
        assert.equal(ctx.options.url, 'https://example.com');

        // The feature image comes from an attachment in a different file
        // than the post that references it
        const withImage = processed.posts.filter((post: any) => post.data.feature_image);
        assert.equal(withImage.length, 2);
        assert.equal(
            withImage[0].data.feature_image,
            'https://images.unsplash.com/photo-1601276861758-2d9c5ca69a17?ixlib=rb-1.2.1&ixid=eyJhcHBfaWQiOjEyMDd9&auto=format&fit=crop&w=1268&q=80'
        );
    });

    it('Can read post_meta', async function () {
        const input = await readSync('has-meta.xml');
        const xml: any = await xmlUtils.parseXml(input);

        const items = xml?.rss?.channel?.item || [];
        const itemsArray = Array.isArray(items) ? items : [items];

        const post = itemsArray[0];
        const metaValues = await processWPMeta(post);

        assert.deepEqual(metaValues, {
            lorem1234: '433',
            ab_view_count: '394',
            amazonS3_cache: {
                '//example1234com.s3.ca-central-1.amazonaws.com/wp-content/uploads/2019/05/26182814/abcdefg-12345-logo.png':
                    {id: '7050', source_type: 'media-library'},
                '//abcdefg1234.com/wp-content/uploads/2019/05/abcdefg-12345-logo.png': {
                    id: '7050',
                    source_type: 'media-library'
                }
            },
            _wp_attachment_metadata: {
                width: 3510,
                height: 1974,
                file: '2014/10/IMG_2347.jpg',
                sizes: {
                    large: {
                        file: 'IMG_2347-1024x575.jpg',
                        height: 575,
                        'mime-type': 'image/jpeg',
                        width: 1024
                    },
                    medium: {
                        file: 'IMG_2347-300x168.jpg',
                        height: 168,
                        'mime-type': 'image/jpeg',
                        width: 300
                    },
                    thumbnail: {
                        file: 'IMG_2347-150x150.jpg',
                        height: 150,
                        'mime-type': 'image/jpeg',
                        width: 150
                    }
                },
                image_meta: {
                    aperture: 7.1,
                    credit: '',
                    camera: 'Canon EOS DIGITAL REBEL XSi',
                    caption: '',
                    created_timestamp: 1224982961,
                    copyright: '',
                    focal_length: '135',
                    iso: '200',
                    shutter_speed: '0.005',
                    title: '',
                    orientation: 1
                }
            },
            _et_dynamic_cached_shortcodes: [],
            _et_dynamic_cached_attributes: []
        });
    });

    it('Can unserialize postmeta with mismatched byte counts from XML newline normalization', async function () {
        // XML parsers normalize \r\n to \n, but PHP serialize byte counts
        // reflect the original \r\n. This simulates that mismatch.
        const post = {
            'wp:postmeta': {
                'wp:meta_key': 'td_post_theme_settings',
                // s:69 simulates the original \r\n byte count; actual content is 68 bytes after XML normalization
                'wp:meta_value':
                    'a:1:{s:11:"td_subtitle";s:69:"Lorem ipsum dolor sit amet, préservé à travers la même façon. \n";}'
            }
        };

        const metaValues = await processWPMeta(post);

        assert.deepEqual(metaValues, {
            td_post_theme_settings: {
                td_subtitle: 'Lorem ipsum dolor sit amet, préservé à travers la même façon. \n'
            }
        });
    });

    it('Can unserialize postmeta containing PHP stdClass objects', async function () {
        // WordPress plugins like Smush serialize data with O:8:"stdClass" objects.
        // php-serialize defaults to strict mode which throws on unknown classes.
        const post = {
            'wp:postmeta': {
                'wp:meta_key': 'img_optimize_data',
                'wp:meta_value':
                    'a:2:{s:5:"stats";a:3:{s:4:"time";d:0.16999999999999998;s:5:"bytes";i:6031;s:7:"percent";d:1.47;}s:5:"sizes";a:2:{s:6:"medium";O:8:"stdClass":3:{s:5:"bytes";i:288;s:7:"percent";d:1.8799999999999999;s:10:"size_before";i:15304;}s:9:"thumbnail";O:8:"stdClass":3:{s:5:"bytes";i:67;s:7:"percent";d:0.91000000000000003;s:10:"size_before";i:7354;}}}'
            }
        };

        const metaValues = await processWPMeta(post);

        assert.equal(metaValues.img_optimize_data.stats.bytes, 6031);
        assert.equal(metaValues.img_optimize_data.stats.percent, 1.47);
        assert.equal(metaValues.img_optimize_data.sizes.medium.bytes, 288);
        assert.equal(metaValues.img_optimize_data.sizes.medium.size_before, 15304);
        assert.equal(metaValues.img_optimize_data.sizes.thumbnail.bytes, 67);
        assert.equal(metaValues.img_optimize_data.sizes.thumbnail.size_before, 7354);
    });

    it('Can extract Yoast SEO meta title and description', async function () {
        let ctx: any = {
            options: {
                drafts: true,
                pages: true,
                posts: true
            }
        };
        const input = await readSync('has-yoast-meta.xml');
        const processed = await process.all(input, ctx);

        // Post with Yoast metadata
        const yoastPost = processed.posts.find((p: any) => p.data.slug === 'my-sample-post');
        assert.equal(yoastPost.data.meta_title, 'My Custom SEO Title for Search Engines');
        assert.equal(
            yoastPost.data.meta_description,
            'A short description of the post for search engine results pages'
        );

        // Post without Yoast metadata should not have meta_title or meta_description
        const noYoastPost = processed.posts.find((p: any) => p.data.slug === 'no-yoast');
        assert.equal(noYoastPost.data.meta_title, null);
        assert.equal(noYoastPost.data.meta_description, null);
    });

    it('Can extract multiple authors from Co-Authors Plus format', async function () {
        let ctx: any = {
            options: {
                drafts: true,
                pages: true,
                posts: true
            }
        };
        const input = await readSync('co-authors-plus.xml');
        const processed = await process.all(input, ctx);

        // Post with 2 authors
        const multiAuthorPost = processed.posts[0];
        assert.deepEqual(multiAuthorPost.data.title, 'Multi-Author Post');
        assert.equal(multiAuthorPost.data.authors.length, 2);
        assert.equal(multiAuthorPost.data.author, undefined);
        assert.deepEqual(multiAuthorPost.data.authors[0].data.slug, 'alice-smith');
        assert.deepEqual(multiAuthorPost.data.authors[0].data.name, 'Alice Smith');
        assert.deepEqual(multiAuthorPost.data.authors[0].data.email, 'alice@example.com');
        assert.deepEqual(multiAuthorPost.data.authors[1].data.slug, 'bob-jones');
        assert.deepEqual(multiAuthorPost.data.authors[1].data.name, 'Bob Jones');
        assert.deepEqual(multiAuthorPost.data.authors[1].data.email, 'bob@example.com');
    });

    it('Can extract three authors from Co-Authors Plus format', async function () {
        let ctx: any = {
            options: {
                drafts: true,
                pages: true,
                posts: true
            }
        };
        const input = await readSync('co-authors-plus.xml');
        const processed = await process.all(input, ctx);

        // Post with 3 authors
        const threeAuthorPost = processed.posts[1];
        assert.deepEqual(threeAuthorPost.data.title, 'Three Author Post');
        assert.equal(threeAuthorPost.data.authors.length, 3);
        assert.equal(threeAuthorPost.data.author, undefined);
        assert.deepEqual(threeAuthorPost.data.authors[0].data.slug, 'alice-smith');
        assert.deepEqual(threeAuthorPost.data.authors[1].data.slug, 'bob-jones');
        assert.deepEqual(threeAuthorPost.data.authors[2].data.slug, 'carol-white');
    });

    it('Uses single author field for single Co-Authors Plus entry', async function () {
        let ctx: any = {
            options: {
                drafts: true,
                pages: true,
                posts: true
            }
        };
        const input = await readSync('co-authors-plus.xml');
        const processed = await process.all(input, ctx);

        // Post with 1 author via Co-Authors Plus should use author field, not authors array
        const singleCoAuthorPost = processed.posts[2];
        assert.deepEqual(singleCoAuthorPost.data.title, 'Single Co-Author Post');
        assert.equal(singleCoAuthorPost.data.authors, undefined);
        assert.ok(typeof singleCoAuthorPost.data.author === 'object' && singleCoAuthorPost.data.author !== null);
        assert.deepEqual(singleCoAuthorPost.data.author.data.slug, 'bob-jones');
        assert.deepEqual(singleCoAuthorPost.data.author.data.name, 'Bob Jones');
        assert.deepEqual(singleCoAuthorPost.data.author.data.email, 'bob@example.com');
    });

    it('Deduplicates Co-Authors Plus author entries', async function () {
        let ctx: any = {
            options: {
                drafts: true,
                pages: true,
                posts: true
            }
        };
        const input = await readSync('co-authors-plus.xml');
        const processed = await process.all(input, ctx);

        // Post with duplicate author entries should be deduplicated
        const duplicateAuthorPost = processed.posts[3];
        assert.deepEqual(duplicateAuthorPost.data.title, 'Duplicate Author Entries Post');
        assert.equal(duplicateAuthorPost.data.authors.length, 2);
        assert.equal(duplicateAuthorPost.data.author, undefined);
        assert.deepEqual(duplicateAuthorPost.data.authors[0].data.slug, 'alice-smith');
        assert.deepEqual(duplicateAuthorPost.data.authors[1].data.slug, 'bob-jones');
    });

    it('Can convert audio enclosure metadata to audio card', async function () {
        let ctx: any = {
            options: {
                drafts: true,
                pages: true,
                posts: true,
                url: 'https://example.com'
            }
        };

        const input = await readSync('has-audio-enclosure.xml');
        const processed = await process.all(input, ctx);
        const post = processed.posts[0];

        assert.ok(
            post.data.html.includes(
                '<!--kg-card-begin: html--><audio controls style="width: 100%"><source src="http://media.libsyn.com/media/example/podcast.mp3" type="audio/mpeg"><p>Download <a href="http://media.libsyn.com/media/example/podcast.mp3" download="podcast.mp3">podcast.mp3</a></p></audio><!--kg-card-end: html-->'
            ),
            'Should contain an HTML audio element with source and download link'
        );
        assert.ok(post.data.html.includes('This is the episode description'), 'Should still contain the post content');
    });

    it('Does not prepend audio element when post contains a libsyn embed', async function () {
        let ctx: any = {
            options: {
                drafts: true,
                pages: true,
                posts: true,
                url: 'https://example.com'
            }
        };

        const input = await readSync('has-audio-enclosure-with-libsyn-embed.xml');
        const processed = await process.all(input, ctx);
        const post = processed.posts[0];

        assert.ok(!post.data.html.includes('<audio'), 'Should not contain an audio element');
        // Assert the libsyn iframe survived by parsing its src and checking the real
        // host, rather than a substring match that any host containing "libsyn.com"
        // (e.g. libsyn.com.evil.com) could satisfy.
        const iframeMatch = post.data.html.match(/<iframe[^>]*?\bsrc\s*=\s*["']([^"']+)["'][^>]*>/i);
        assert.ok(iframeMatch, 'Should still contain the libsyn iframe');
        const iframeHost = new URL(iframeMatch[1]).hostname;
        assert.ok(
            iframeHost === 'libsyn.com' || iframeHost.endsWith('.libsyn.com'),
            'Should still contain the libsyn iframe'
        );
        assert.ok(post.data.html.includes('This is the episode description'), 'Should still contain the post content');
    });
});

describe('HTML Processing', function () {
    it('Outputs unchanged HTML is `rawHtml` option is set', async function () {
        const html = `<p style="font-weight: 400;">Hello</p><img data-src="https://example.com/image.jpg" />`;

        const processed = await process.processHTMLContent({html, options: {rawHtml: true}});

        assert.deepEqual(
            processed,
            '<!--kg-card-begin: html--><p style="font-weight: 400;">Hello</p><img data-src="https://example.com/image.jpg" /><!--kg-card-end: html-->'
        );
    });

    it('Converts YouTube line to embed', async function () {
        const html = `Hello world
https://www.youtube.com/watch?v=ABCD1234xYz
Lorem Ipsum`;

        const processed = await process.preProcessContent({html});

        assert.deepEqual(
            processed,
            'Hello world\n' +
                '<iframe loading="lazy" title width="160" height="9" src="https://www.youtube.com/embed/ABCD1234xYz?feature=oembed" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>\n' +
                'Lorem Ipsum'
        );
    });

    it('Converts YouTube line with spaces to embed', async function () {
        const html = `Hello world
            https://www.youtube.com/watch?v=ABCD1234xYz
Lorem Ipsum`;

        const processed = await process.preProcessContent({html});

        assert.deepEqual(
            processed,
            'Hello world\n' +
                '<iframe loading="lazy" title width="160" height="9" src="https://www.youtube.com/embed/ABCD1234xYz?feature=oembed" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>\n' +
                'Lorem Ipsum'
        );
    });

    it('Converts YouTube Shorts line to embed', async function () {
        const html = `Hello world
https://www.youtube.com/shorts/aBcD3fGh1jK
Lorem Ipsum`;

        const processed = await process.preProcessContent({html});

        assert.deepEqual(
            processed,
            'Hello world\n' +
                '<iframe loading="lazy" title width="160" height="9" src="https://www.youtube.com/embed/aBcD3fGh1jK?feature=oembed" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>\n' +
                'Lorem Ipsum'
        );
    });

    it('Does not convert YouTube line to embed if line has other text', async function () {
        const html = `Hello world
Watch https://www.youtube.com/watch?v=ABCD1234xYz this
Lorem Ipsum`;

        const processed = await process.preProcessContent({html});

        assert.deepEqual(
            processed,
            'Hello world\n' + 'Watch https://www.youtube.com/watch?v=ABCD1234xYz this\n' + 'Lorem Ipsum'
        );
    });

    it('Removes first image in post when it matches the featured image', async function () {
        const html = '<p><img src="https://example.com/feature.jpg" /></p><p>Body text.</p>';

        const processed = await process.processHTMLContent({
            html,
            featureImageSrc: 'https://example.com/feature.jpg',
            options: {}
        });
        assert.ok(processed.includes('Body text.'));
        assert.ok(!processed.includes('https://example.com/feature.jpg'));
    });

    it('Removes bare first <img> when it matches the featured image', async function () {
        const html = '<img src="https://example.com/feature.jpg" /><p>Body text.</p>';

        const processed = await process.processHTMLContent({
            html,
            featureImageSrc: 'https://example.com/feature.jpg',
            options: {}
        });
        assert.ok(processed.includes('Body text.'));
        assert.ok(!processed.includes('https://example.com/feature.jpg'));
    });

    it('Removes non-Koenig comments but keeps Koenig card comments', async function () {
        const html =
            '<!-- wp:paragraph --><p>Body text.</p><!-- /wp:paragraph --><!--kg-card-begin: html--><div>Card</div><!--kg-card-end: html-->';

        const processed = await process.processHTMLContent({html, options: {}});
        assert.equal(processed, '<p>Body text.</p><!--kg-card-begin: html--><div>Card</div><!--kg-card-end: html-->');
    });

    it('Returns empty content for posts that are only comments', async function () {
        const processed = await process.processHTMLContent({
            html: '<!-- wp:paragraph -->\n<!-- /wp:paragraph -->',
            options: {}
        });
        assert.equal(processed, '');
    });
});
