import parse from './lib/parse-members-csv.js';
import process, {parseCompGift} from './lib/process.js';
import {memberStats} from './lib/read-csv.js';
import type {SubstackMembers, SubstackMembersContext} from './lib/types.js';

export type {
    SubstackCompGiftThreshold,
    SubstackMembersOptions,
    SubstackMembersLog,
    SubstackMembersContext,
    SubstackSubscriberRow,
    SubstackMemberRow,
    SubstackMember,
    SubstackMembers,
    SubstackMemberStats
} from './lib/types.js';

export default async (ctx: SubstackMembersContext): Promise<SubstackMembers> => {
    const parsed = await parse(ctx);
    const normalized = await process(parsed, ctx);

    return normalized;
};

export {parseCompGift, memberStats};
