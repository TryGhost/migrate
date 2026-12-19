import type {GhostResourceData} from '../types.js';

export default (json: GhostResourceData) => {
    if (!json.posts) {
        return json;
    }

    json.posts.forEach((post: GhostResourceData) => {
        let tags: GhostResourceData[] = post.data.tags || [];
        let publicTags: GhostResourceData[] = [];
        let internalTags: GhostResourceData[] = [];

        // Filter out empty tags
        tags = tags.filter(tag => tag.data.name.length);

        tags.forEach(tag => {
            if (tag.data.name.includes('#')) {
                internalTags.push(tag);
            } else {
                publicTags.push(tag);
            }
        });

        post.data.tags = [...publicTags, ...internalTags];
    });

    return json;
};
