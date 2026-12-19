import baseTemplate from './base-template.js';
import stripMeta, {resetSlugs} from './meta-to-ghost.js';
import processPostRelations from './process-post-relations.js';
import validate from './validate.js';
import reorderTags from './reorder-tags.js';
import {removeEmptyUsers} from './remove-empty.js';
import type {GhostJSON, ToGhostJSONInput, ToGhostJSONOptions} from '../types.js';

// `ctx` is accepted for backwards compatibility but unused
export default async (
    input: ToGhostJSONInput,
    options: ToGhostJSONOptions = {},
    _ctx?: unknown
): Promise<GhostJSON> => {
    // Reset module-level slug deduplication state so each call is independent
    resetSlugs();

    // Construct a basic Ghost JSON template
    let output = baseTemplate();

    // Validate data and potentially alter if needed
    input = await validate(input);

    // Reorder tags so #internal-tags appear last
    input = reorderTags(input);

    // Process relationships from nested form
    output.data = processPostRelations(input);

    // Strip any meta data from the input / flatten structures
    output.data = stripMeta(output.data, options);

    // Remove empty users (without posts)
    output.data = removeEmptyUsers(output.data);

    return output as GhostJSON;
};
