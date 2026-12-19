/* c8 ignore start */
/** A parsed attribute value, after type-casting (`"5"` becomes `5`, `"true"` becomes `true`). */
export type ShortcodeAttributeValue = string | number | boolean | undefined;

/** Attributes parsed from a shortcode's opening tag, keyed by attribute name. */
export type ShortcodeAttributes = Record<string, ShortcodeAttributeValue>;

/** The argument passed to a shortcode callback. */
export interface ShortcodeCallbackArgs {
    attrs: ShortcodeAttributes;
    /** The text between the opening and closing tags; `undefined` for a self-closing shortcode like `[hr]`. */
    content: string | undefined;
}

/** Returns the HTML that replaces the whole matched shortcode. */
export type ShortcodeCallback = (args: ShortcodeCallbackArgs) => string;

/** A registered shortcode handler. */
export interface ShortcodeDefinition {
    name: string;
    /** For `addWitSplit`: the inner tag the content is split on, e.g. `else` for `[else]`. */
    split?: string;
    /** For `addWitSplit`: the index of the split part passed to the callback as `content`. */
    target?: number;
    callback: ShortcodeCallback;
}

/** A shortcode found in text by `hasKnownShortcode`. */
export interface ShortcodeMatch {
    name: string;
    match: RegExpMatchArray;
}
/* c8 ignore stop */
