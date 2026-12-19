import errors from '@tryghost/errors';
import fsUtils from '@tryghost/mg-fs-utils';

type memberObject = {
    email: string;
    name: string | null;
    note: string | null;
    subscribed_to_emails: boolean;
    stripe_customer_id: string | null;
    complimentary_plan: boolean;
    labels: string[];
    created_at: string;
};

type processDataOptions = {
    pathToCsv?: string;
    csvContent?: string;
    addLabel?: string | null;
    segments?: string | string[] | null;
    includeUnsubscribed: boolean;
};

type processOptions = {
    pathToCsv?: string | string[];
    pathToZip?: string;
    addLabel?: string | null;
    segments?: string | string[] | null;
    includeUnsubscribed?: boolean;
};

const colMapper = (fieldNames: string[], member: any) => {
    let keys = Object.keys(member);

    let useThis;

    fieldNames.forEach((name: any) => {
        if (keys.includes(name)) {
            useThis = member[name];
        }
    });

    return useThis;
};

// TODO: It's possible the first column is always the email…
const emailFields = ['Email', 'email', 'Email Address', 'Deine E-Mail Adresse'];
const firstNameFields = ['First Name'];
const lastNameFields = ['Last Name'];

const truthyValues = ['yes', 'y', 'true', '1', 'x'];
const falsyValues = ['no', 'n', 'false', '0'];

// Accepts `['A', 'B']`, `'A, B'`, or a mix of both, and returns a clean list of column names
const normalizeSegments = (segments?: string | string[] | null): string[] => {
    if (!segments) {
        return [];
    }

    const list = Array.isArray(segments) ? segments : [segments];

    return list
        .flatMap(item => item.replace(/"/g, '').split(','))
        .map(item => item.trim())
        .filter(item => item);
};

// Get the labels a member should have for the given segment column.
// - Empty or "no"-like values add nothing
// - "yes"-like values add the column name
// - Anything else is treated as a comma-separated list of labels (how Mailchimp exports groups)
//   Commas that are part of a label are escaped as `\,` in the export. Those don't split the label, but
//   the comma is dropped, as Ghost splits the labels column on every comma when importing
const segmentLabels = (columnName: string, value: unknown): string[] => {
    if (typeof value !== 'string') {
        return [];
    }

    const cleaned = value.replace(/"/g, '').trim();

    if (!cleaned || falsyValues.includes(cleaned.toLowerCase())) {
        return [];
    }

    if (truthyValues.includes(cleaned.toLowerCase())) {
        return [columnName];
    }

    return cleaned
        .split(/(?<!\\),/)
        .map(item => item.replace(/\\,/g, '').trim())
        .filter(item => item);
};

// Use the first valid date from CONFIRM_TIME or OPTIN_TIME. If the row has
// dates but none are valid, fail with the member's email rather than silently
// stamping them with the import time.
const signupDateFor = (member: any, email: string): string | null => {
    const values = [member?.CONFIRM_TIME, member?.OPTIN_TIME].filter(Boolean);

    for (const value of values) {
        const date = new Date(value);

        if (!Number.isNaN(date.getTime())) {
            return date.toISOString();
        }
    }

    if (values.length) {
        throw new errors.ValidationError({
            message: `Invalid signup date for ${email}: ${values.join(', ')}`,
            context: {email, CONFIRM_TIME: member?.CONFIRM_TIME, OPTIN_TIME: member?.OPTIN_TIME}
        });
    }

    return null;
};

const processData = async ({
    pathToCsv,
    csvContent,
    addLabel,
    segments,
    includeUnsubscribed = false
}: processDataOptions) => {
    const csvData = csvContent ? await fsUtils.csv.parseString(csvContent) : await fsUtils.csv.parseCSV(pathToCsv!);
    const segmentColumns = normalizeSegments(segments);

    let theMembers: memberObject[] = [];

    csvData.forEach((member: any) => {
        // Completely skip unsubscribed members
        if (!includeUnsubscribed && member?.UNSUB_TIME) {
            return;
        }

        const email: any = colMapper(emailFields, member);
        const firstName: any = colMapper(firstNameFields, member);
        const lastName: any = colMapper(lastNameFields, member);

        let newMember: memberObject = {
            email: email.trim(),
            name: null,
            note: null,
            subscribed_to_emails: false,
            stripe_customer_id: null,
            complimentary_plan: false,
            labels: [],
            created_at: new Date().toISOString()
        };

        if (firstName || lastName) {
            let allNames: string[] = [];

            if (firstName) {
                allNames.push(firstName.trim());
            }

            if (lastName) {
                allNames.push(lastName.trim());
            }

            newMember.name = allNames.join(' ');
        }

        if (addLabel) {
            let labels = addLabel.replace(/"/g, '').split(',');

            labels.forEach((label: string) => {
                newMember.labels.push(label.trim());
            });
        }

        if (member?.TAGS) {
            let tags = member.TAGS.replace(/"/g, '').split(',');

            tags.forEach((tag: string) => {
                newMember.labels.push(tag.trim());
            });
        }

        for (const columnName of segmentColumns) {
            for (const label of segmentLabels(columnName, member[columnName])) {
                if (!newMember.labels.includes(label)) {
                    newMember.labels.push(label);
                }
            }
        }

        const signupDate = signupDateFor(member, newMember.email);

        if (signupDate) {
            newMember.created_at = signupDate;
        }

        if (member?.UNSUB_TIME) {
            newMember.subscribed_to_emails = false;
            newMember.labels.push(`mailchimp-unsubscribed`);
            newMember.note = `Unsubscribed to emails on ${member.UNSUB_TIME}`;
        } else {
            newMember.subscribed_to_emails = true;
        }

        theMembers.push(newMember);
    });

    return theMembers;
};

const process = async ({pathToCsv, pathToZip, addLabel, segments, includeUnsubscribed = false}: processOptions) => {
    const newObj: memberObject[] = [];

    if (pathToZip) {
        const zipEntries: any = [];

        fsUtils.zip.read(pathToZip, (entryName: any, zipEntry: any) => {
            if (entryName.endsWith('.csv')) {
                zipEntries.push({
                    name: entryName,
                    data: zipEntry.getData().toString('utf8')
                });
            }
        });

        for (const entry of zipEntries) {
            let pro = await processData({
                csvContent: entry.data,
                segments,
                addLabel,
                includeUnsubscribed
            });

            newObj.push(...pro);
        }
    } else if (pathToCsv) {
        const paths: string[] = typeof pathToCsv === 'string' ? [pathToCsv] : pathToCsv;

        for (const list of paths) {
            let processed: any = await processData({
                pathToCsv: list,
                addLabel,
                segments,
                includeUnsubscribed
            });

            newObj.push(...processed);
        }
    }

    return newObj;
};

export {process, processData, normalizeSegments};
