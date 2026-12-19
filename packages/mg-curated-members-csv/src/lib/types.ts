/* c8 ignore start */
export type CuratedMembersOptions = {
    pathToFile: string;
    freeLabel?: string;
};

export type CuratedMembersContext = {
    options: CuratedMembersOptions;
    logs?: unknown[];
};

/** A row of the Curated subscribers CSV export */
export type CuratedMemberRow = {
    'Email Address': string;
    'Subscribed at'?: string;
    [key: string]: string | undefined;
};

export type CuratedMember = {
    email: string;
    subscribed_to_emails: boolean;
    complimentary_plan: boolean;
    stripe_customer_id: null;
    created_at: Date;
    expiry: null;
    type: string;
    labels?: string;
};

/** Members grouped by their `type` */
export type CuratedMembers = Record<string, CuratedMember[]>;
/* c8 ignore stop */
