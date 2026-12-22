import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach, beforeEach, it} from 'node:test';
import {MigrateContext, TagContext, AuthorContext} from '@tryghost/mg-context';
import AssetScraper from '@tryghost/mg-assetscraper-db';
import fsUtils from '@tryghost/mg-fs-utils';
import ghostSource from '../sources/ghost.js';
import {makeTaskRunner} from '../lib/utilities/task-runner.js';
import {createRecorder} from './helpers/record-runner.js';

const gif = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1');
const local = (name: string) => `__GHOST_URL__/content/images/example-com/${name}.gif`;

let directory: string;
let fileCache: any;
let context: any;
let assetScraper: AssetScraper;
let requested: string[];

beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ghost-assets-progress-'));
    fileCache = new fsUtils.FileCache('ghost-assets-progress', {tmpPath: directory});
    assetScraper = new AssetScraper(fileCache, {allowAllDomains: true, strictErrors: true});
    await assetScraper.init();
    requested = [];
    assetScraper.getRemoteMedia = async url => {
        requested.push(url);
        return {body: gif, headers: {'content-type': 'image/gif'}, statusCode: 200};
    };
    context = new MigrateContext({storage: 'memory'});
    await context.init();
});

afterEach(async () => {
    assetScraper.close();
    await context.close();
    await rm(directory, {recursive: true, force: true});
});

async function addPosts() {
    for (const type of ['post', 'page']) {
        const post = await context.addPost();
        post.set('title', type);
        post.set('type', type);
        post.set('html', `<img src="https://example.com/${type}.gif">`);
        post.set('created_at', new Date('2024-01-01T00:00:00Z'));
        post.addTag({name: 'News', slug: 'news', feature_image: 'https://example.com/tag.gif'});
        post.addAuthor({
            name: 'Writer',
            slug: 'writer',
            email: 'writer@example.com',
            profile_image: 'https://example.com/author.gif'
        });
        post.save(context.db);
    }
}

async function runAssets() {
    const task = ghostSource.getFullTaskList({}).find(step => step.title === 'Fetch images via AssetScraper')!;
    const {renderer, tasks} = createRecorder();
    await makeTaskRunner([task], {renderer}).run({
        migrateContext: context,
        allowScrape: {assets: true},
        errors: [],
        assetScraper
    });
    return tasks[0];
}

it('shows a task for each used post, tag and author, and saves their assets', async () => {
    await addPosts();
    new TagContext({initialData: {name: 'Unused', slug: 'unused'}}).save(context.db);
    new AuthorContext({initialData: {name: 'Unused', slug: 'unused', email: 'unused@example.com'}}).save(context.db);

    const task = await runAssets();

    assert.deepEqual(
        task.subtasks.map(({title}) => title),
        ['1/2: Post: post', '2/2: Post: page', '1/1: Tag: News - news', '1/1: Author: Writer - writer']
    );
    assert.ok(task.subtasks.every(subtask => subtask.status === 'completed'));
    const posts = await context.getAllPosts();
    assert.deepEqual(
        posts.map((post: any) => post.get('html')),
        ['post', 'page'].map(name => `<img src="${local(name)}">`)
    );
    assert.equal(posts[0].data.tags[0].get('feature_image'), local('tag'));
    assert.equal(posts[0].data.authors[0].get('profile_image'), local('author'));
});

it('completes when there is no content', async () => {
    const task = await runAssets();

    assert.equal(task.status, 'completed');
    assert.deepEqual(task.subtasks, []);
});

it('passes on storage failures and stops later processing', async () => {
    await addPosts();
    fileCache.writeContentFile = async () => {
        throw new Error('Asset storage failed');
    };

    await assert.rejects(runAssets(), /Asset storage failed/);

    assert.ok(!requested.some(url => /tag|author/.test(url)));
    const posts = await context.getAllPosts();
    assert.deepEqual(
        posts.map((post: any) => post.get('html')),
        ['post', 'page'].map(name => `<img src="https://example.com/${name}.gif">`)
    );
});
