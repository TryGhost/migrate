export interface QueueStats {
    completed: number;
    skipped: number;
    errors: Array<{title: string; error: Error}>;
}

export interface TaskInfo {
    title: string;
    depth: number;
    parentTitle?: string;
    parentId?: number;
    taskId?: number;
    /** A message about the task, such as its result. */
    output?: string | null;
    /** Leave the task on screen once it finishes, as its `Subtasks` asked. */
    keepOnScreen?: boolean;
}

export interface Renderer {
    onTaskPending?(info: TaskInfo): void;
    onTaskStart(info: TaskInfo): void;
    /** The task changed its title or output. */
    onTaskUpdate?(info: TaskInfo): void;
    /** The task returned subtasks. `total` is how many to expect, if known. */
    onSubtasksStart?(info: TaskInfo, total?: number): void;
    onTaskComplete(info: TaskInfo): void;
    onTaskError(info: TaskInfo, error: Error): void;
    onTaskSkip(info: TaskInfo): void;
    onQueueEnd(stats: QueueStats): void;
}
