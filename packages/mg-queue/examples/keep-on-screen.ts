// Run from the packages/mg-queue/ directory:
//   npx tsx examples/keep-on-screen.ts
//
// A small migration. Every step is listed from the start, and finished posts stay beneath theirs.
/* eslint-disable no-console */
import {Queue, Task, DynamicRenderer, Subtasks} from '../src/index.js';

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}

const posts = [
    {title: 'Coffee', images: ['beans.jpg', 'cup.jpg', 'missing.jpg']},
    {title: 'Tea', images: ['leaves.jpg']},
    {title: 'Water', images: []},
    {title: 'Juice', images: ['orange.jpg', 'apple.jpg']}
];

function createPostTask(post: typeof posts[number], index: number): Task {
    const title = `${index + 1}/${posts.length}: ${post.title}`;

    return {
        title,
        task: async (ctx) => {
            let missing = 0;

            // These don't set `keepOnScreen`, so each image disappears once it has downloaded
            return new Subtasks(post.images.map(image => ({
                title: image,
                task: async () => {
                    await delay(300 + Math.random() * 600);
                    if (image === 'missing.jpg') {
                        missing += 1;
                    }
                }
            })), {
                after: async () => {
                    if (missing > 0) {
                        ctx.update({title: `${title} (${missing} missing)`});
                    }
                }
            });
        }
    };
}

const tasks: Task[] = [
    {
        title: 'Read export',
        task: async (ctx) => {
            // Messages show beneath the task. The last one stays, unless it is set to `null`
            ctx.update({output: 'Reading export.xml'});
            await delay(800);
            ctx.update({output: `${posts.length} posts found`});
        }
    },
    {
        title: 'Download images',
        task: async () => {
            return new Subtasks(posts.map(createPostTask), {
                concurrency: 2,
                keepOnScreen: true
            });
        }
    },
    {
        title: 'Write import file',
        task: async () => {
            // Other output is moved above the list, rather than breaking it
            console.warn('Warning: this was printed while the queue was running');
            await delay(800);
        }
    }
];

const queue = new Queue({
    concurrency: 1,
    renderer: new DynamicRenderer({keepOnScreen: true})
});

await queue.run(tasks);
