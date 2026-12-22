import assert from 'node:assert/strict';
import {after, before, describe, it, mock} from 'node:test';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ui} from '@tryghost/pretty-cli';
import getTaskRunner from '../lib/utilities/json.js';
import jsonEmail from '../commands/json/email.js';
import jsonHtml from '../commands/json/html.js';
import jsonHtmlCard from '../commands/json/html-card.js';
import jsonSlugify from '../commands/json/slugify.js';
import {recordRunner} from './helpers/record-runner.js';
import type {RunContext} from '../lib/types.js';

let directory: string;
let cachePath: string | undefined;

before(async () => {
    directory = await mkdtemp(join(tmpdir(), 'migrate-json-'));
    // FileCache keeps its temporary copies under CACHE_PATH; keep them out of the real cache.
    cachePath = process.env.CACHE_PATH;
    process.env.CACHE_PATH = directory;
});

after(async () => {
    if (cachePath === undefined) {
        delete process.env.CACHE_PATH;
    } else {
        process.env.CACHE_PATH = cachePath;
    }
    await rm(directory, {recursive: true, force: true});
});

/** Write `data` as a Ghost JSON file in its own directory and return its path. */
async function ghostJSON(data: unknown) {
    const folder = await mkdtemp(join(directory, 'input-'));
    const path = join(folder, 'export.json');
    await writeFile(path, JSON.stringify(data));
    return path;
}

const written = async (path: string) => JSON.parse(await readFile(join(path, '..', 'ghost-import.json'), 'utf8'));

const context = (): RunContext => ({errors: [], warnings: []});

describe('JSON utilities', () => {
    it('adds slugs to posts, tags and users from their title or name', async () => {
        const path = await ghostJSON({
            posts: [{title: 'Hello World'}, {title: 'Kept', slug: 'kept'}, {}],
            tags: [{name: 'News Tag'}],
            users: [{name: 'Jane Doe'}]
        });
        const ctx = context();
        await getTaskRunner('slugify', path, {renderer: 'silent'}).run(ctx);
        const result = await written(path);
        assert.deepEqual(
            result.posts.map((post: any) => post.slug),
            ['hello-world', 'kept', undefined]
        );
        assert.equal(result.tags[0].slug, 'news-tag');
        assert.equal(result.users[0].slug, 'jane-doe');
        assert.equal(ctx.outputFile, join(path, '..', 'ghost-import.json'));
    });

    it('adds slugs to posts alone, inside a data wrapper', async () => {
        const path = await ghostJSON({data: {posts: [{title: 'Only Posts'}]}});
        await getTaskRunner('slugify', path, {renderer: 'silent'}).run(context());
        assert.equal((await written(path)).data.posts[0].slug, 'only-posts');
    });

    it('adds fake email addresses to users inside a db export', async () => {
        const path = await ghostJSON({
            db: [{data: {posts: [], users: [{name: 'Jane Doe', slug: 'jane'}, {slug: 'joe'}]}}]
        });
        await getTaskRunner('email', path, {renderer: 'silent'}).run(context());
        const users = (await written(path)).db[0].data.users;
        assert.deepEqual(
            users.map((user: any) => user.email),
            ['jane@example.com', 'joe@example.com']
        );
    });

    it('converts HTML to Lexical, optionally as HTML cards', async () => {
        const path = await ghostJSON({posts: [{title: 'Post', html: '<p>Hello</p>'}]});
        const runner = recordRunner({getTaskRunner: options => getTaskRunner('html', path, options)}, {});
        await runner.run(context());
        assert.equal(runner.tasks[2].title, 'Convert HTML -> Lexical');
        const [post] = (await written(path)).posts;
        assert.equal(JSON.parse(post.lexical).root.children[0].type, 'paragraph');

        const card = recordRunner({getTaskRunner: options => getTaskRunner('html', path, options)}, {htmlCard: true});
        await card.run(context());
        assert.equal(card.tasks[2].title, 'Convert HTML -> Lexical [HTML Card]');
    });

    it('carries on when a resource fails, naming those that did', async t => {
        t.mock.method(console, 'warn', () => {});
        // Inline MathML can't be converted
        const path = await ghostJSON({
            posts: [
                {title: 'Math', html: '<p>a <math><mi>x</mi></math> b</p>'},
                {title: 'Post', html: '<p>Hello</p>'}
            ]
        });
        const runner = recordRunner({getTaskRunner: options => getTaskRunner('html', path, options)}, {});
        const ctx = context();
        await runner.run(ctx);
        const {output, status, subtasks} = runner.tasks[2];
        assert.deepEqual([status, output], ['completed', '1 failed: Converting Math']);
        assert.deepEqual(
            subtasks.map(({title}) => title),
            ['Converting Math (failed)', 'Converting Post']
        );
        assert.deepEqual(ctx.errors, []);
        const [math, post] = (await written(path)).posts;
        assert.equal(math.lexical, undefined);
        assert.ok(post.lexical);

        const many = await ghostJSON({
            posts: [1, 2, 3, 4, 5, 6].map(title => ({title, html: '<p>a <math><mi>x</mi></math> b</p>'}))
        });
        const manyRunner = recordRunner({getTaskRunner: options => getTaskRunner('html', many, options)}, {});
        await manyRunner.run(context());
        assert.match(manyRunner.tasks[2].output!, /^6 failed: (Converting \d, ){5}…$/);
    });

    it('records errors when the file has no resources to work on', async () => {
        for (const type of ['html', 'slugify', 'email'] as const) {
            const path = await ghostJSON({});
            const ctx = context();
            await assert.rejects(getTaskRunner(type, path, {renderer: 'silent'}).run(ctx));
            assert.equal(ctx.errors.length, 1, type);
        }
    });
});

/** Run `command` with pretty-cli's log silenced, returning what it logged. */
async function runCommand(command: {run: (argv: any) => Promise<void>}, argv: any) {
    const info = mock.method(ui.log, 'info', () => {});
    const ok = mock.method(ui.log, 'ok', () => {});
    try {
        argv.renderer = 'silent';
        await command.run(argv);
        return {
            info: info.mock.calls.map(call => String(call.arguments[0])),
            ok: ok.mock.calls.map(call => String(call.arguments[0]))
        };
    } finally {
        info.mock.restore();
        ok.mock.restore();
    }
}

describe('JSON commands', () => {
    const commands = [
        [jsonEmail, 'json-email', 'Running email addition on'],
        [jsonHtml, 'json-html', 'Running html conversion on'],
        [jsonHtmlCard, 'json-html-card', 'Running html conversion on'],
        [jsonSlugify, 'json-slugify', 'Running slug addition on']
    ] as const;

    for (const [command, id, running] of commands) {
        it(`${id} registers its options`, () => {
            const flags: string[] = [];
            const sywac: any = {
                boolean: (flag: string) => flags.push(flag),
                string: (flag: string) => flags.push(flag)
            };
            command.setup(sywac);
            assert.equal(command.id, id);
            assert.ok(flags.includes('-V --verbose'));
            assert.ok(flags.includes('--veryVerbose'));
        });

        it(`${id} runs quietly, verbosely and very verbosely`, async () => {
            const users = [{name: 'Jane Doe', slug: 'jane', email: 'jane@example.com'}];
            const path = await ghostJSON({posts: [{title: 'Post', slug: 'post', html: '<p>Hi</p>'}], users});

            const quiet = await runCommand(command, {pathToJSON: path});
            assert.deepEqual(quiet.info, []);
            assert.match(quiet.ok[0], /^Successfully written output to .+ghost-import\.json in \d+ms\.$/);

            const argv: any = {pathToJSON: path, veryVerbose: true};
            const loud = await runCommand(command, argv);
            assert.equal(argv.verbose, true);
            assert.equal(loud.info[0], `${running} ${path}`);
            assert.equal(loud.info[1], 'Done');
            assert.match(loud.info.at(-1)!, /^Cached files can be found at /);
        });

        it(`${id} logs errors`, async () => {
            const path = join(directory, 'missing.json');
            const result = await runCommand(command, {pathToJSON: path, verbose: true});
            assert.equal(result.info[1], 'Done with errors');
            assert.match(result.info.at(-1)!, /^Cached files can be found at /);
        });
    }
});
