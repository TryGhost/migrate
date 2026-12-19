import ObjectID from '../utils/object-id.js';
import schema from '../utils/schema.js';
import type {GhostResourceData} from '../types.js';

export default (json: GhostResourceData) => {
    json.users = json.users || [];
    json.tags = json.tags || []; // expected to be empty

    // We create these fresh as all relation processing should be done in here
    json.posts_authors = [];
    json.posts_tags = [];
    json.posts_meta = [];

    const findPostRelations = (postData: GhostResourceData, relation: string) => {
        let relations: any[] = [];
        let pluralForm = schema.RESOURCE_SINGULAR_TO_PLURAL[relation];

        // Only use plural key when it's actually an array (e.g. authors: [a, b]).
        // When single-author Co-Authors Plus posts set authors: undefined and author: <person>,
        // we must not take this branch or we'd process no one and orphan the post.
        if (pluralForm in postData && Array.isArray(postData[pluralForm])) {
            relations = postData[pluralForm];
            delete postData[pluralForm];
        } else if (relation in postData) {
            relations.push(postData[relation]);
            delete postData[relation];
        }

        return relations;
    };

    const findMatchingItem = (match: GhostResourceData, location: string): GhostResourceData | undefined => {
        const matchData = match.data || match;
        return json[location].find((item: GhostResourceData) => {
            // eslint-disable-line array-callback-return
            const itemData = item.data || item;
            // @TODO: need to scrape, or post-process scrape for user and tag slugs
            if (itemData.id && matchData.id && itemData.id === matchData.id) {
                return item;
            } else if (itemData.slug && matchData.slug && itemData.slug === matchData.slug) {
                return item;
            } else if (itemData.name && matchData.name && itemData.name === matchData.name) {
                return item;
            } else if ((item.url ?? match.url) != null && item.url === match.url) {
                // eslint-disable-line eqeqeq
                return item;
            }
        });
    };

    // Normalise author to { url, data } shape so matching and IDs work
    const normaliseAuthor = (author: GhostResourceData) => {
        if (!author) {
            return author;
        }
        if ('data' in author && typeof author.data === 'object' && author.data !== null) {
            return author;
        }
        return {
            url: author.url || author.slug || '',
            data: 'data' in author ? author.data : author
        };
    };

    const processPostAuthors = (postData: GhostResourceData) => {
        let postAuthors = findPostRelations(postData, 'author');

        postAuthors.forEach((author: GhostResourceData) => {
            author = normaliseAuthor(author);
            if (!author || !(author.data || author)) {
                return;
            }
            const authorData = author.data || author;
            let user = findMatchingItem(author, 'users');

            if (!user) {
                user = author;
                if (!user.data) {
                    user = {url: authorData.slug || authorData.name || '', data: authorData};
                }
                user.data.id = user.data.id || new ObjectID();
                json.users.push(user);
            }

            const userData = user.data || user;
            if (!userData.id) {
                userData.id = new ObjectID();
            }

            json.posts_authors.push({
                post_id: postData.id,
                author_id: userData.id
            });
        });

        // Ensure no author-like keys remain on the post (Ghost expects users + posts_authors only)
        schema.AUTHOR_ALIASES.forEach(key => {
            delete postData[key];
        });
    };

    const processPostTags = (postData: GhostResourceData) => {
        let postTags = findPostRelations(postData, 'tag');

        postTags.forEach((postTag: GhostResourceData) => {
            let tag = findMatchingItem(postTag, 'tags');

            if (!tag) {
                tag = postTag;
                tag.data.id = tag.data.id || new ObjectID();
                json.tags.push(tag);
            }

            if (tag && !tag.data.id) {
                tag.data.id = new ObjectID();
            }

            json.posts_tags.push({
                post_id: postData.id,
                tag_id: tag.data.id
            });
        });
    };

    const processPostMeta = (postData: GhostResourceData) => {
        let postMeta: GhostResourceData = {
            post_id: postData.id
        };

        // List from https://github.com/TryGhost/Ghost/blob/main/core/server/data/schema/schema.js#L63-L79
        const metaKeys = [
            'og_image',
            'og_title',
            'og_description',
            'twitter_image',
            'twitter_title',
            'twitter_description',
            'meta_title',
            'meta_description',
            'email_subject',
            'frontmatter',
            'feature_image_alt',
            'feature_image_caption',
            'email_only'
        ];

        metaKeys.forEach(item => {
            if (postData[item]) {
                postMeta[item] = postData[item];
                delete postData[item];
            }
        });

        json.posts_meta.push(postMeta);

        return postData;
    };

    const processPostRelations = (post: GhostResourceData) => {
        try {
            // Support both wrapped ({ url, data: { ... } }) and flat post shapes
            const postData = post.data !== undefined ? post.data : post;
            if (!postData.id) {
                postData.id = new ObjectID();
            }

            processPostAuthors(postData);
            processPostTags(postData);
            const metaProcessed = processPostMeta(postData);
            if (post.data !== undefined) {
                post.data = metaProcessed;
            }
        } catch (error) {
            (error as {reference?: unknown}).reference = post.url;
            throw error;
        }
    };

    if (json.posts) {
        json.posts.forEach(processPostRelations);
    }

    return json;
};
