import {domUtils} from '@tryghost/mg-utils';

/** Prefix a root-relative path such as `/images/photo.jpg` with the site's origin. */
function absolute(origin: string, path: string | null): string | null {
    return path?.startsWith('/') ? `${origin}/${path.replace(/^\/|\/$/g, '')}` : null;
}

/** The nearest sibling in `direction` that isn't whitespace-only text. */
function contentSibling(node: Node, direction: 'previousSibling' | 'nextSibling'): Node | null {
    let sibling = node[direction];
    while (sibling && sibling.nodeType === 3 && !sibling.textContent?.trim()) {
        sibling = sibling[direction];
    }
    return sibling;
}

/** Whether `node` is inline content that would run into an unwrapped paragraph's text. */
function isInline(node: Node | null): boolean {
    return Boolean(node) && !['UL', 'OL', 'P'].includes((node as Element).tagName);
}

/**
 * Clean the HTML of one Jekyll post. With the live site's `url`, root-relative links and image sources become
 * absolute URLs on the site's origin, so a site hosted in a subdirectory still resolves them. A paragraph inside a
 * list item is unwrapped.
 */
export default function processHtml(rawHtml: string, url?: string | null): string {
    return domUtils.processFragment(rawHtml, parsed => {
        if (url) {
            // The origin, not the full URL: relative-to-root paths ignore the subdirectory a site was hosted in.
            const origin = new URL(url).origin;
            for (const anchor of parsed.$('a')) {
                const href = absolute(origin, anchor.getAttribute('href'));
                if (href) {
                    anchor.setAttribute('href', href);
                }
            }
            for (const img of parsed.$('img')) {
                const src = absolute(origin, img.getAttribute('src'));
                if (src) {
                    img.setAttribute('src', src);
                }
            }
        }

        for (const li of parsed.$('li')) {
            const paragraphs = Array.from(li.children).filter(child => child.tagName === 'P');

            // An item holding nothing outside one paragraph (except whitespace) keeps the compact tight-list shape.
            if (
                paragraphs.length === 1 &&
                Array.from(li.childNodes).every(
                    node => node === paragraphs[0] || (node.nodeType === 3 && !node.textContent?.trim())
                )
            ) {
                li.replaceChildren(...Array.from(paragraphs[0].childNodes));
                continue;
            }

            // Otherwise unwrap each paragraph in place, so the item keeps its other paragraphs and its nested lists.
            // A line break keeps the paragraph from running into text beside it. A nested list needs none, as
            // it starts on its own line; neither does a following paragraph, which adds its own break when its
            // turn comes.
            for (const paragraph of paragraphs) {
                if (isInline(contentSibling(paragraph, 'previousSibling'))) {
                    paragraph.before(li.ownerDocument.createElement('br'));
                }
                if (isInline(contentSibling(paragraph, 'nextSibling'))) {
                    paragraph.after(li.ownerDocument.createElement('br'));
                }
                paragraph.replaceWith(...Array.from(paragraph.childNodes));
            }
        }

        return parsed.html().trim();
    });
}
