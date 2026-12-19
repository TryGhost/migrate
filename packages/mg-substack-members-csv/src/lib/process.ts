import type {
    SubstackCompGiftThreshold,
    SubstackMember,
    SubstackMemberRow,
    SubstackMembers,
    SubstackMembersContext,
    SubstackMembersOptions
} from './types.js';

/** A member while it is being processed, before its labels are joined into a string */
type ProcessingMember = Omit<SubstackMember, 'labels'> & {labels: string[]};

const processCompGift = (
    member: ProcessingMember,
    {thresholdYearOrDate, beforeThreshold}: SubstackCompGiftThreshold
): ProcessingMember => {
    const sType = member.type;
    const thresholdDate =
        typeof (thresholdYearOrDate as Date)?.getMonth === 'function'
            ? (thresholdYearOrDate as Date)
            : new Date().setFullYear(new Date().getFullYear() + (thresholdYearOrDate as number));

    if (new Date(member.expiry as Date) > thresholdDate) {
        const expiry = member.expiry as Date;
        member.type = 'comp';
        member.complimentary_plan = true;
        member.stripe_customer_id = null;
        member.note = `Substack expiry date: ${expiry.toISOString()}`;
        member.info = `${sType} member after threshold - importing as complimentary: ${member.email}`;
        member.labels = [`exp-${expiry.getFullYear()}-${('00' + (expiry.getMonth() + 1)).slice(-2)}`];
    } else if (beforeThreshold === 'none') {
        member.type = 'skip';
        member.info = `${sType} member below threshold - skipping: ${member.email}`;
    } else {
        member.type = beforeThreshold;
        if (member.stripe_customer_id) {
            member.note = `Previous Stripe Customer ID: ${member.stripe_customer_id}`;
            member.stripe_customer_id = null;
        }
        member.info = `${sType} member below threshold - importing as '${beforeThreshold}': ${member.email}`;
    }
    return member;
};

const processOptions = (member: ProcessingMember, options: SubstackMembersOptions): SubstackMember => {
    const comp = options.comp as SubstackCompGiftThreshold;
    const gift = options.gift as SubstackCompGiftThreshold;

    if (member.type === 'skip') {
        return member;
    }

    if (member.type === 'comp') {
        member = processCompGift(member, comp);
        member.labels.push(options.compLabel as string);
    } else if (member.type === 'gift') {
        member = processCompGift(member, gift);
        member.labels.push(options.giftLabel as string);
    } else if (member.type === 'paid') {
        member.labels.push(options.paidLabel as string);
    } else if (member.type === 'ios_app') {
        member = processCompGift(member, comp);
        member.labels.push('substack-ios');
    } else {
        member.labels.push(options.freeLabel as string);
    }

    // Combine the array of labels into a comma-separated string
    (member as SubstackMember).labels = member.labels.join(', ');

    return member as SubstackMember;
};

const processMember = (sMember: SubstackMemberRow, options: SubstackMembersOptions): SubstackMember => {
    let member: ProcessingMember = {
        email: sMember.email,
        // Substack exports email subscriptions preferences the opposite way of how we need it
        subscribed_to_emails: sMember.email_disabled === 'true' ? false : true,
        complimentary_plan: false,
        stripe_customer_id: sMember.stripe_customer_id ? sMember.stripe_customer_id : null,
        created_at: new Date(sMember.created_at),
        expiry: sMember.expiry ? new Date(sMember.expiry) : null,
        type: sMember.type,
        labels: []
    };

    if (member.type === 'free' && member.stripe_customer_id) {
        member.note = `Previous Stripe Customer ID: ${member.stripe_customer_id}`;
        member.stripe_customer_id = null;
        member.info = member.note;
    }

    // possible group members with type `paid`, but no Stripe ID
    if (member.type === 'paid' && !member.stripe_customer_id) {
        member.type = 'free';
        member.labels.push('Possible Group Membership');
        member.info = `possible group membership: ${member.email}`;
    }

    if (member?.email?.match(/@deletion-request\.substack\.com$/gi)) {
        member.type = 'skip';
        member.info = `deletion request - skipping: ${member.email}`;
    }

    return processOptions(member, options);
};

export function parseCompGift(val: string | SubstackCompGiftThreshold): SubstackCompGiftThreshold;
export function parseCompGift(
    val: string | SubstackCompGiftThreshold | undefined
): SubstackCompGiftThreshold | undefined;
export function parseCompGift(val: string | SubstackCompGiftThreshold | undefined) {
    if (typeof val !== 'string') {
        return val;
    }

    let [yearsOrDate, before] = val.split(':');
    let thresholdYearOrDate: number | Date;

    if (yearsOrDate.length >= 4) {
        thresholdYearOrDate = new Date(yearsOrDate.replace(/([0-9]{4})([0-9]{2})([0-9]{2})/, `$1-$2-$3T12:00:00+0000`));
    } else {
        thresholdYearOrDate = parseInt(yearsOrDate);
    }

    return {
        thresholdYearOrDate,
        beforeThreshold: before
    };
}

export default async (input: SubstackMemberRow[], ctx: SubstackMembersContext): Promise<SubstackMembers> => {
    const {options} = ctx;
    const logs: NonNullable<SubstackMembersContext['logs']> = [];
    ctx.logs = logs;

    if (options.subs) {
        options.hasSubscribers = true;
    }

    options.comp = parseCompGift(options.comp);
    options.gift = parseCompGift(options.gift);

    const processed = await input.map(member => processMember(member, options));

    // format the returned array into an object, using the assigned member.type
    // as a key:
    // {
    //   free: [{},{},...],
    //   comp: [{},{},...],
    //   paid: [{},{},...],
    //   skip: [{},{},...],
    // }
    const output = processed.reduce(function reduceByType(acc: SubstackMembers, obj) {
        let key = obj.type;
        if (!acc[key]) {
            acc[key] = [];
        }
        if (obj.info) {
            // write all changes done into our logs
            logs.push({
                info: obj.info,
                member: obj.email,
                expiry: obj.expiry
            });
        }
        acc[key].push(obj);
        return acc;
    }, {});

    return output;
};
