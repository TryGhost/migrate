import fetch from './lib/fetch.js';

const contentStats = fetch.contentStats;
const discover = fetch.discover;

export default {
    contentStats,
    discover,
    fetch
};

export {mapPost} from './lib/mapper.js';
export type {GhostApiPost} from './lib/mapper.js';
export type {BrowseOptions, BrowseResponse, GhostAdminClient, PaginationMeta, Post, Tag, User} from './lib/types.js';
