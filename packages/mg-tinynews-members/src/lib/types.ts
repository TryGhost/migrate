/* c8 ignore start */
export type TinynewsMembersOptions = {
    /** Path to the Tiny News members CSV */
    pathToFile: string;
};

export type TinynewsMembersContext = {
    options: TinynewsMembersOptions;
    logs?: unknown[];
};

/** A row of a Tiny News members CSV export, keyed by column name */
export type TinynewsMemberRow = Record<string, string>;

export type TinynewsMember = {
    email: string;
    name: string;
    complimentary_plan: boolean;
    /** ISO 8601 date string */
    created_at: string;
    labels: string[];
    subscribed_to_emails: boolean;
};
/* c8 ignore stop */
