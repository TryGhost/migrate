import parse from './lib/parse-members-csv.js';
import process from './lib/process.js';
import type {CuratedMembersContext, CuratedMembers} from './lib/types.js';

export type {
    CuratedMembersOptions,
    CuratedMembersContext,
    CuratedMemberRow,
    CuratedMember,
    CuratedMembers
} from './lib/types.js';

export default async (ctx: CuratedMembersContext): Promise<CuratedMembers> => {
    const parsed = await parse(ctx);
    const normalized = await process(parsed, ctx);

    return normalized;
};
