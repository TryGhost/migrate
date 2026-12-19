import type {
    CuratedMember,
    CuratedMemberRow,
    CuratedMembers,
    CuratedMembersContext,
    CuratedMembersOptions
} from './types.js';

const processOptions = (member: CuratedMember, options: CuratedMembersOptions) => {
    if (options.freeLabel) {
        member.labels = options.freeLabel;
    }

    return member;
};

const processMember = (sMember: CuratedMemberRow, options: CuratedMembersOptions) => {
    const createdAtDate = sMember['Subscribed at'] ? new Date(sMember['Subscribed at']) : new Date();

    let member: CuratedMember = {
        email: sMember['Email Address'],
        subscribed_to_emails: true,
        complimentary_plan: false,
        stripe_customer_id: null,
        created_at: createdAtDate,
        expiry: null,
        type: 'free'
    };

    return processOptions(member, options);
};

export default async (input: CuratedMemberRow[], ctx: CuratedMembersContext): Promise<CuratedMembers> => {
    const {options} = ctx;
    ctx.logs = [];

    const processed = await input.map(member => processMember(member, options));

    const output = processed.reduce(function reduceByType(acc: CuratedMembers, obj) {
        let key = obj.type;
        if (!acc[key]) {
            acc[key] = [];
        }
        acc[key].push(obj);
        return acc;
    }, {});

    return output;
};
