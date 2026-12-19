import type {TinynewsMember, TinynewsMemberRow, TinynewsMembersContext} from './types.js';

const emailFields = ['Email', 'email'];
const firstNameFields = ['Name', 'First name'];
const lastNameFields = ['Surname', 'Last name'];
const createdAtFields = ['Created at', 'Date added'];
const statusFields = ['Status', 'status'];

const colMapper = (opts: string[], obj: TinynewsMemberRow): string | undefined => {
    let keys = Object.keys(obj);

    let useThis;

    opts.forEach(opt => {
        if (keys.includes(opt)) {
            useThis = obj[opt];
        }
    });

    return useThis;
};

const processMember = (tMember: TinynewsMemberRow): TinynewsMember => {
    const email = colMapper(emailFields, tMember) as string;
    const firstName = colMapper(firstNameFields, tMember);
    const lastName = colMapper(lastNameFields, tMember);
    const createdAt = colMapper(createdAtFields, tMember) as string;
    // Numeric statuses are kept from the JS version, though CSV values are always strings
    const status = colMapper(statusFields, tMember) as string | number | undefined;

    let member: TinynewsMember = {
        email: email,
        name: [firstName, lastName]
            .map(e => (e as string).trim())
            .join(' ')
            .trim(),
        complimentary_plan: false,
        created_at: new Date(createdAt).toISOString(), // Given values are UTC
        labels: ['tinynews'],
        subscribed_to_emails: false
    };

    if (tMember?.Tags) {
        member.labels = member.labels.concat(
            tMember.Tags.replace(/\|/gm, ',')
                .split(',')
                .filter(e => e)
                .map(e => e.trim())
        );
    }

    if (status === 'Subscribed' || status === '1' || status === 1 || status === '2' || status === 2) {
        member.subscribed_to_emails = true;
    }

    return member;
};

export default async (input: TinynewsMemberRow[], ctx: TinynewsMembersContext): Promise<TinynewsMember[]> => {
    ctx.logs = [];

    const processed = await input.map(member => processMember(member));

    return processed;
};
