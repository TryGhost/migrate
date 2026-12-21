/* c8 ignore start */
import type {Listr, ListrBaseClassOptions, ListrRendererFactory, ListrRendererValue, ListrTaskObject} from 'listr2';

/** Options read by SmartRenderer, passed to it by listr2 as the renderer options. */
export interface SmartRendererOptions {
    /** How many tasks to render in full before collapsing to the summary view. Default 30. */
    maxFullTasks?: number;
    /** Clear the output when the list ends without an error. Default false. */
    clearOutput?: boolean;
    /** Show the subtask pointer for pending tasks with subtasks. Default true. */
    showSubtasks?: boolean;
    [key: string]: unknown;
}

/** A listr2 task as SmartRenderer sees it; the renderer stores its spinner on the task. */
export type SmartRendererTask = ListrTaskObject<any, ListrRendererFactory, ListrRendererFactory> & {
    spinner?: () => string;
};

/** Options accepted by makeTaskRunner: listr2 options plus a few shorthands. */
export type TaskRunnerOptions = Omit<ListrBaseClassOptions<any, any, any>, 'renderer'> & {
    /** Renderer to use when not verbose. Defaults to SmartRenderer. */
    renderer?: ListrRendererValue;
    /** Use listr2's verbose renderer. */
    verbose?: boolean;
    /** Run tasks one after the other and exit on the first error. */
    topLevel?: boolean;
    [key: string]: any;
};

/** The listr2 task list makeTaskRunner returns. */
export type TaskRunner = Listr<any, any, any>;
/* c8 ignore stop */
