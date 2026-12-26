// Run from the packages/mg-queue/ directory:
//   npx tsx examples/subtasks.ts
/* eslint-disable no-console */
import {Queue, Task, VerboseRenderer, Subtasks} from '../src/index.js';

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}

const files = ['image1.jpg', 'image2.jpg', 'image3.jpg'];

// Subtasks are only created as they are reached, so memory doesn't grow with how many there are
async function* generatePosts(count: number): AsyncGenerator<Task> {
    for (let i = 1; i <= count; i += 1) {
        console.log(`    (creating post ${i})`);
        yield {
            title: `Post ${i}`,
            task: async () => {
                await delay(50);
            }
        };
    }
}

const tasks: Task[] = [
    {
        title: 'Download files (parallel)',
        task: async () => {
            return new Subtasks(files.map(f => ({
                title: `Download ${f}`,
                task: async () => {
                    await delay(50 + Math.random() * 100);
                }
            })), {concurrency: 3});
        }
    },
    {
        title: 'Process files (sequential)',
        task: async () => {
            return new Subtasks([
                {
                    title: 'Step 1: Validate',
                    task: async () => {
                        await delay(50);
                    }
                },
                {
                    title: 'Step 2: Transform',
                    task: async () => {
                        await delay(50);
                    }
                },
                {
                    title: 'Step 3: Save',
                    task: async () => {
                        await delay(50);
                    }
                }
            ], {sequential: true});
        }
    },
    {
        title: 'Process posts (generated, then saved)',
        task: async () => {
            return new Subtasks(generatePosts(5), {
                concurrency: 2,
                // Runs once every subtask has finished, and before the parent completes
                after: async () => {
                    await delay(50);
                    console.log('    (all posts processed, saving)');
                }
            });
        }
    }
];

const queue = new Queue({
    concurrency: 1,
    renderer: new VerboseRenderer()
});

await queue.run(tasks);
