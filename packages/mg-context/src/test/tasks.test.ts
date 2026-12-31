import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {tmpdir} from 'node:os';
import {readFile, unlink} from 'node:fs/promises';
import {Queue, Subtasks} from '@tryghost/mg-queue';
import type {Task} from '@tryghost/mg-queue';
import {MigrateContext} from '../index.js';

describe('MigrateContext as tasks', () => {
    it('Runs tasks', async () => {
        const context: any = {
            MGContext: new MigrateContext()
        };
        const tasks: Task[] = [];

        tasks.push({
            title: 'Init context',
            task: async () => {
                await context.MGContext.init();
            }
        });

        tasks.push({
            title: 'Make posts',
            task: async () => {
                const subTasks: Task[] = [];

                for (let i = 0; i < 2; i++) {
                    subTasks.push({
                        title: `Task ${i + 1}`,
                        task: async () => {
                            await new Promise(r => setTimeout(r, 50)); // eslint-disable-line no-promise-executor-return

                            const post = await context.MGContext.addPost();
                            post.set('title', `My Post ${i + 1}`);
                            post.set('slug', `my-post-${i + 1}`);
                            post.set('status', 'draft');
                            post.set('created_at', new Date(`2023-11-28T12:0${i + 1}:01.000Z`));
                            post.set('updated_at', new Date(`2023-11-28T12:0${i + 1}:03.000Z`));
                            post.set('published_at', new Date(`2023-11-28T12:0${i + 1}:02.000Z`));
                            post.set('html', `<p>My Post content ${i + 1}</p>`);
                            await post.save(context.MGContext.db);
                        }
                    });
                }

                return new Subtasks(subTasks, {concurrency: 3});
            }
        });

        tasks.push({
            title: 'Add tag & author to all',
            task: async () => {
                await context.MGContext.forEachPost(async (post: any) => {
                    post.addTag({
                        name: 'My Tag',
                        slug: 'my-tag'
                    });

                    post.addAuthor({
                        name: 'Jane',
                        slug: 'jane',
                        email: 'jane@example.com'
                    });

                    await post.save(context.MGContext.db);
                });
            }
        });

        tasks.push({
            title: 'Add tag to second',
            task: async () => {
                const selectPost = await context.MGContext.findPosts({title: 'My Post 2'});

                selectPost[0].addTag({
                    name: 'Second Tag',
                    slug: 'second-tag'
                });

                await selectPost[0].save(context.MGContext.db);
            }
        });

        tasks.push({
            title: 'Get JSON',
            task: async () => {
                context.writtenFiles = await context.MGContext.writeGhostJson(tmpdir(), {filename: 'tasks-test'});
            }
        });

        tasks.push({
            title: 'Close context',
            task: async () => {
                await context.MGContext.close();
            }
        });

        const {errors} = await new Queue({concurrency: 1, exitOnError: true}).run(tasks);
        assert.deepEqual(errors, []);

        const json = JSON.parse(await readFile(context.writtenFiles[0].path, 'utf-8'));
        const data = json.data;

        assert.deepEqual(Object.keys(json), ['meta', 'data']);
        assert.deepEqual(Object.keys(data), ['posts', 'users', 'tags', 'posts_authors', 'posts_tags', 'posts_meta']);

        assert.deepEqual(data.posts[0].title, 'My Post 1');
        assert.deepEqual(data.posts[1].title, 'My Post 2');

        assert.deepEqual(data.tags[0].name, 'My Tag');
        assert.deepEqual(data.tags[1].name, 'Second Tag');

        const firstTagID = data.tags[0].id;
        const secondTagID = data.tags[1].id;

        assert.equal(data.posts_tags[0].tag_id, firstTagID);
        assert.equal(data.posts_tags[1].tag_id, firstTagID);
        assert.equal(data.posts_tags[2].tag_id, secondTagID);

        await unlink(context.writtenFiles[0].path);
    });
});
