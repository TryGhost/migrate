import {slugify} from '@tryghost/string';
import emailValidator from 'node-email-verifier';
import type {GhostResourceData} from '../types.js';

export default async (json: GhostResourceData) => {
    if (!json.posts) {
        return json;
    }

    json.posts.forEach((item: GhostResourceData, index: number) => {
        let input = item.data;

        // String length data from https://github.com/TryGhost/Ghost/blob/main/ghost/core/server/data/schema/schema.js
        let properties: Record<string, number> = {
            title: 255,
            slug: 185,
            custom_excerpt: 300,
            og_title: 300,
            og_description: 500,
            twitter_title: 300,
            twitter_description: 500,
            meta_title: 300,
            meta_description: 500,
            email_subject: 300,
            feature_image_alt: 125
        };

        let tagProperties: Record<string, number> = {
            name: 185,
            slug: 185
        };

        for (const [propKey, propValue] of Object.entries(properties)) {
            if (input[propKey] && input[propKey].length > propValue) {
                let truncated = input[propKey].substring(0, propValue).trim();

                // eslint-disable-next-line no-console
                console.warn(
                    `${propKey} for post slug "${item.data.slug}" is too long.\nOriginal: "${input[propKey]}"\nTruncated to: "${truncated}"`
                );

                input[propKey] = truncated;
            }
        }

        input?.tags?.forEach((tag: GhostResourceData, iindex: number) => {
            for (const [propKey, propValue] of Object.entries(tagProperties)) {
                if (tag.data[propKey] && tag.data[propKey].length > propValue) {
                    let truncated = tag.data[propKey].substring(0, propValue).trim();

                    // eslint-disable-next-line no-console
                    console.warn(
                        `${propKey} for tag slug "${input.tags[iindex].data.slug}" is too long.\nOriginal: "${input.tags[iindex].data[propKey]}"\nTruncated to: "${truncated}"`
                    );

                    input.tags[iindex].data[propKey] = truncated;
                }
            }
        });

        json.posts[index].data = input;
    });

    if (json?.users?.length) {
        for await (const [index, item] of (json.users as GhostResourceData[]).entries()) {
            let isEmailValid = false;

            try {
                // Without options, the validator resolves to a boolean
                isEmailValid = (await emailValidator(item.data.email)) as boolean;
            } catch {
                // Silently fail here as we don't want to break the migration
                // Just fall back to the <user-slug>@example.com
            }

            if (!isEmailValid) {
                // The local part (before the @) must be 50 chars or fewer to pass Ghost's email validation
                item.data.email = `${slugify(item?.data?.slug || item?.data?.name || 'author')
                    .slice(0, 50)
                    .replace(/-+$/, '')}@example.com`;
            }

            json.users[index] = item;
        }
    }

    return json;
};
