import LinkFixer from './lib/LinkFixer.js';
import {stringUtils} from '@tryghost/mg-utils';

export type {
    BuildMapContext,
    FixablePost,
    FixContext,
    FixTask,
    FixTaskWrapper,
    LinkedResource,
    LinkFixerPost,
    LinkLookup,
    LinkMap
} from './lib/LinkFixer.js';

export default LinkFixer;
export const cleanURL = stringUtils.cleanURL;
