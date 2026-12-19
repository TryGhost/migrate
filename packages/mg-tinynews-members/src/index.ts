import parse from './lib/parse-members-csv.js';
import process from './lib/process.js';
import type {TinynewsMember, TinynewsMembersContext} from './lib/types.js';

export type {TinynewsMembersOptions, TinynewsMembersContext, TinynewsMemberRow, TinynewsMember} from './lib/types.js';

export default async (ctx: TinynewsMembersContext): Promise<TinynewsMember[]> => {
    const parsed = await parse(ctx);
    const normalized = await process(parsed, ctx);

    return normalized;
};
