// Run from the packages/mg-queue/ directory:
//   npx tsx examples/dynamic-renderer.ts
//
// A migration with 20,000 posts. Steps stay on screen, but posts and their images are only shown while they are active.
// For a small migration that also keeps its posts on screen, see keep-on-screen.ts.
/* eslint-disable no-console */
import {Queue, Task, DynamicRenderer, Subtasks} from '../src/index.js';

const POST_COUNT = 20000;
const POSTS_PER_FILE = 2000;

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}

const format = (count: number) => count.toLocaleString('en');

// Most posts have nothing to download, but some have a few images and the odd one has a whole gallery
function countImages(post: number): number {
    if (post % 5000 === 0) {
        return 60;
    }
    return post % 400 === 0 ? 8 : 0;
}

let downloaded = 0;
let failed = 0;

function createImageTasks(post: number): Task[] {
    return Array.from({length: countImages(post)}, (_, index) => ({
        title: `${index + 1}/${countImages(post)}: https://example.com/post-${post}/${index + 1}.jpg`,
        task: async () => {
            await delay(100 + Math.random() * 200);
            // A missing image shouldn't stop a migration, so count it rather than throwing
            if (index === 7) {
                failed += 1;
            } else {
                downloaded += 1;
            }
        }
    }));
}

// Posts are only created as the queue reaches them. In a real migration, read them from a database here
async function* generatePosts(): AsyncGenerator<Task> {
    for (let post = 1; post <= POST_COUNT; post += 1) {
        yield {
            title: `${format(post)}/${format(POST_COUNT)}: Post ${post}`,
            task: async () => {
                return new Subtasks(createImageTasks(post), {
                    concurrency: 3,
                    // Save the post once its images have downloaded
                    after: async () => {
                        await delay(1);
                    }
                });
            }
        };
    }
}

const tasks: Task[] = [
    {
        title: 'Read export',
        task: async (ctx) => {
            ctx.update({output: 'Reading export.xml'});
            await delay(1000);
            ctx.update({output: `${format(POST_COUNT)} posts found`});
        }
    },
    {
        title: 'Download images',
        task: async (ctx) => {
            return new Subtasks(generatePosts(), {
                concurrency: 5,
                // A generator's length isn't known, so this lets the status line show `… of 20000 completed`
                total: POST_COUNT,
                after: async () => {
                    ctx.update({output: `${format(downloaded)} downloaded, ${format(failed)} failed`});
                }
            });
        }
    },
    {
        title: 'Write import files',
        task: async () => {
            return new Subtasks(Array.from({length: POST_COUNT / POSTS_PER_FILE}, (_, index) => ({
                title: `ghost-import-${index + 1}.json`,
                task: async () => {
                    await delay(150);
                }
            })), {sequential: true});
        }
    },
    {
        title: 'Write ZIP',
        skip: true,
        task: async () => {}
    }
];

const queue = new Queue({
    concurrency: 1,
    exitOnError: true,
    renderer: new DynamicRenderer({
        keepOnScreen: true
    })
});

const stats = await queue.run(tasks);

console.log(`\nCompleted ${format(stats.completed)} tasks, using ${Math.round(process.memoryUsage().heapUsed / 1e6)}MB of memory`);
