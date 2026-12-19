import type {
    ShortcodeAttributes,
    ShortcodeAttributeValue,
    ShortcodeCallback,
    ShortcodeDefinition,
    ShortcodeMatch
} from './types.js';

export default class Shortcodes {
    shortcodes: ShortcodeDefinition[];
    html: string;

    constructor() {
        this.shortcodes = [];
        this.html = '';
    }

    add(name: string, callback: ShortcodeCallback): void {
        this.shortcodes.push({name, callback});
    }

    addWitSplit(name: string, split: string, target: number, callback: ShortcodeCallback): void {
        this.shortcodes.push({name, split, target, callback});
    }

    unwrap(name: string): void {
        this.shortcodes.push({
            name,
            callback: ({content}) => {
                return `${content} `;
            }
        });
    }

    unwrapFromQuotes(string = ''): string {
        const chars = ['’', '”', '“', '‘', '"', '&quot;', '&#8221;', '&#8243;'];
        const quoteRegExp = new RegExp(`^(${chars.join('|')})|(${chars.join('|')})$`, 'gm');
        return string.replace(quoteRegExp, '');
    }

    parseAttributes(attributesString?: string): ShortcodeAttributes {
        const tagAttrRegExp = new RegExp(
            `([\\w-]+)\\s*=\\s*"([^"]*)"(?:\\s|$)|([\\w-]+)\\s*=\\s*'([^']*)'(?:\\s|$)|([\\w-]+)\\s*=\\s*([^\\s'"]+)(?:\\s|$)|"([^"]*)"(?:\\s|$)|'([^']*)'(?:\\s|$)|(\\S+)(?:\\s|$)`,
            'gmi'
        );

        const tagAttrMatches = [...RegExp.prototype[Symbol.matchAll].call(tagAttrRegExp, attributesString as string)];

        let attributes: ShortcodeAttributes = {};

        tagAttrMatches.forEach(item => {
            let theKey: string | undefined;
            let theValue: ShortcodeAttributeValue;
            if (item[1] && item[2] !== 'undefined') {
                // Quoted key="value" pairs
                theKey = item[1];
                theValue = this.typeCast(item[2]);
            } else if (item[3] && item[4] !== 'undefined') {
                theKey = item[3];
                theValue = this.typeCast(item[4]);
            } else if (item[5] && item[6] !== 'undefined') {
                // Unquoted key=value pairs
                theKey = item[5];
                theValue = this.typeCast(item[6]);
            } else if (item[9]) {
                // Either a bool `someboolkey` of fallback `Study”="true"`
                if (item[9].includes('=')) {
                    let parts = item[9].split('=');
                    theKey = parts[0];
                    theValue = parts[1];
                } else {
                    theKey = item[9];
                    theValue = true;
                }
            }

            theKey = this.unwrapFromQuotes(theKey);

            if (typeof theValue === 'string') {
                theValue = this.unwrapFromQuotes(theValue);
            }

            attributes[theKey] = this.typeCast(theValue);
        });

        return attributes;
    }

    typeCast(value: ShortcodeAttributeValue): ShortcodeAttributeValue {
        // Not supported type values
        if (typeof value !== 'number' && typeof value !== 'boolean' && typeof value !== 'string') {
            return value;
        }

        if (typeof value === 'string' && !value.trim()) {
            return value;
        }

        if (typeof value === 'boolean') {
            return value;
        }

        if (typeof value === 'string' && value.trim() === 'true') {
            return true;
        }

        if (typeof value === 'string' && value.trim() === 'false') {
            return false;
        }

        // A number reaches here too; the regexps below coerce it to a string
        const text = value as string;

        if (/^\d+$/.test(text)) {
            // Is positive int
            return parseInt(text, 10);
        } else if (/^\d+\.\d+$/.test(text)) {
            // Is positive float
            return parseFloat(text);
        } else if (/^-\d+$/.test(text)) {
            // Is negative int
            return parseFloat(text);
        } else if (/^-\d+\.\d+$/.test(text)) {
            // Is negative float
            return parseFloat(text);
        }

        return value.toString();
    }

    hasKnownShortcode(text?: string): ShortcodeMatch | false {
        if (!text) {
            return false;
        }

        let result: ShortcodeMatch | false = false;

        this.shortcodes.forEach(shortcode => {
            let shortcodeName = shortcode.name;

            let shortcodeRegExp = new RegExp(
                `\\[${shortcodeName}(?<attrs>\\s[\\s\\S]*?)?\\](?:(?<content>(?!\\\\s*?(?:\\[${shortcodeName}|\\[\\/(?!${shortcodeName})))[\\s\\S]*?)(\\[\\/${shortcodeName}\\]))?`,
                'm'
            );

            let match = text.match(shortcodeRegExp);

            if (match && match.length) {
                result = {
                    name: shortcodeName,
                    match: match
                };
            }
        });

        return result ? result : false;
    }

    getShortcode(name?: string): ShortcodeDefinition | false | undefined {
        if (!name) {
            return false;
        }

        let foundShortcode = this.shortcodes.filter(n => n.name === name);

        return foundShortcode[0];
    }

    getCallback(name?: string): ShortcodeCallback | false {
        if (!name) {
            return false;
        }

        let foundShortcode = this.shortcodes.filter(n => n.name === name);

        return foundShortcode[0]!.callback;
    }

    process(): string {
        let text = this.html;

        let knownShortcode = this.hasKnownShortcode(text);

        if (knownShortcode) {
            const thisShortcode = this.getShortcode(knownShortcode.name) as ShortcodeDefinition;
            const theCall = thisShortcode.callback;
            const attrs = this.parseAttributes(knownShortcode.match.groups!.attrs);
            let content = knownShortcode.match.groups!.content;

            // If the shortcode has a `split` param & is present in the `content`, split the content and return the target
            if (thisShortcode.split && content!.includes(`[${thisShortcode.split}]`)) {
                const splitContent = content!.split(`[${thisShortcode.split}]`);
                content = splitContent[thisShortcode.target!];
            }

            // content = content?.trim();

            if (theCall) {
                const replacement = theCall({attrs, content});
                text = text.replace(knownShortcode.match[0], () => replacement);
                this.html = text;
            }
        }

        return this.html;
    }

    parse(html: string): string {
        this.html = html;

        // Keep looping all the time a known shortcode is found in the content
        while (this.hasKnownShortcode(this.html)) {
            this.process();
        }

        return this.html;
    }
}
