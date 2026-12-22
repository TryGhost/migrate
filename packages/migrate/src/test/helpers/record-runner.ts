import type {Renderer, TaskInfo} from '@tryghost/mg-queue';
import type {Argv, TaskRunner} from '../../lib/types.js';

export interface RecordedTask {
    title: string;
    output: string | null;
    status: 'running' | 'completed' | 'failed' | 'skipped';
    subtasks: RecordedTask[];
}

/** A renderer that keeps every task it is told about, in the order they start. */
export const createRecorder = () => {
    const tasks: RecordedTask[] = [];
    const all = new Map<number, RecordedTask>();
    const update =
        (status: RecordedTask['status']) =>
        ({taskId, parentId, title, output}: TaskInfo, error?: Error) => {
            let task = all.get(taskId!);
            if (!task) {
                task = {title, output: null, status, subtasks: []};
                all.set(taskId!, task);
                (parentId === undefined ? tasks : all.get(parentId)!.subtasks).push(task);
            }
            Object.assign(task, {title, status, output: error?.message ?? output ?? null});
        };
    const renderer: Renderer = {
        onTaskStart: update('running'),
        onTaskUpdate: update('running'),
        onTaskComplete: update('completed'),
        onTaskError: update('failed'),
        onTaskSkip: update('skipped'),
        onQueueEnd() {}
    };
    return {renderer, tasks};
};

/** A source's task runner, which also records its tasks. */
export const recordRunner = (
    source: {getTaskRunner(options: Argv): TaskRunner},
    options: Argv
): TaskRunner & {tasks: RecordedTask[]} => {
    const {renderer, tasks} = createRecorder();
    const {run} = source.getTaskRunner({...options, renderer});
    return {run, tasks};
};
