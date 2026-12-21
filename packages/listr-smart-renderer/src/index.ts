import SmartRenderer from './lib/smart-renderer.js';
import makeTaskRunner from './lib/task-runner.js';

export default SmartRenderer;

export {makeTaskRunner};
export type {SmartRendererOptions, SmartRendererTask, TaskRunner, TaskRunnerOptions} from './lib/types.js';
