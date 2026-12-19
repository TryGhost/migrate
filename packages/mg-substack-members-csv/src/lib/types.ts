/* c8 ignore start */
/** How comp or gift members are handled, relative to their expiry date */
export type SubstackCompGiftThreshold = {
    /** A cut-off date, or a number of years from now */
    thresholdYearOrDate: number | Date;
    /** The member type to use when the expiry is before the threshold, or `none` to skip them */
    beforeThreshold: string;
};

export type SubstackMembersOptions = {
    /** Path to the Substack signups CSV */
    pathToFile: string;
    /** Path to the Substack subscribers CSV */
    subs?: string;
    hasSubscribers?: boolean;
    /** A `SubstackCompGiftThreshold`, or a string like `10:free` or `20210101:none` */
    comp?: string | SubstackCompGiftThreshold;
    /** A `SubstackCompGiftThreshold`, or a string like `10:free` or `20210101:none` */
    gift?: string | SubstackCompGiftThreshold;
    compLabel?: string;
    giftLabel?: string;
    freeLabel?: string;
    paidLabel?: string;
};

export type SubstackMembersLog = {
    info: string;
    member: string;
    expiry: Date | null;
};

export type SubstackMembersContext = {
    options: SubstackMembersOptions;
    logs?: SubstackMembersLog[];
};

/** A row of the Substack subscribers CSV export */
export type SubstackSubscriberRow = {
    email: string;
    stripe_connected_customer_id?: string;
    type: string;
    [key: string]: string | undefined;
};

/** A row of the Substack signups CSV export, with `stripe_customer_id` and `type` added when parsed */
export type SubstackMemberRow = {
    email: string;
    active_subscription?: string;
    expiry?: string;
    email_disabled?: string;
    created_at: string;
    stripe_customer_id?: string | null;
    type: string;
    [key: string]: string | null | undefined;
};

export type SubstackMember = {
    email: string;
    subscribed_to_emails: boolean;
    complimentary_plan: boolean;
    stripe_customer_id: string | null;
    created_at: Date;
    expiry: Date | null;
    type: string;
    /** A comma-separated string, except for skipped members, which keep the array */
    labels: string | string[];
    note?: string;
    info?: string;
};

/** Members grouped by their `type`, e.g. `free`, `comp`, `paid` and `skip` */
export type SubstackMembers = Record<string, SubstackMember[]>;

export type SubstackMemberStats = {
    allMembers: number;
    hasSubscription: number;
    noSubscription: number;
};
/* c8 ignore stop */
