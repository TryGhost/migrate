/* c8 ignore start */
export type BeehiivSubscription = {
    id: string;
    email: string;
    status: 'active' | 'inactive' | 'validating' | 'pending';
    created: number;
    subscription_tier: 'free' | 'premium';
    subscription_premium_tier_names: string[];
    subscription_premium_tiers?: Array<{
        id: string;
        name: string;
        status: string;
    }>;
    stripe_customer_id: string | null;
    custom_fields: Array<{name: string; value: string}>;
    tags: string[];
};

export type BeehiivPublicationResponse = {
    data: {
        stats: {
            active_subscriptions: number;
        };
    };
};

export type BeehiivSubscriptionsResponse = {
    data: BeehiivSubscription[];
    total_results: number;
    has_more: boolean;
    next_cursor: string | null;
};

export type BeehiivSegment = {
    id: string;
    name: string;
};

export type BeehiivSegmentsResponse = {
    data: BeehiivSegment[];
    limit: number;
    page: number;
    total_results: number;
    total_pages: number;
};

export type BeehiivSegmentMember = {
    id: string;
};

export type BeehiivSegmentMembersResponse = {
    data: BeehiivSegmentMember[];
    limit: number;
    page: number;
    total_results: number;
    total_pages: number;
};

export type BeehiivSegmentMemberships = Record<string, string[]>;

export type GhostMemberObject = {
    email: string;
    name: string | null;
    note: string | null;
    subscribed_to_emails: boolean;
    stripe_customer_id: string;
    complimentary_plan: boolean;
    labels: string[];
    created_at: Date;
};

export type MappedMembers = {
    free: GhostMemberObject[];
    paid: GhostMemberObject[];
};
/* c8 ignore stop */
