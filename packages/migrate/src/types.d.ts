declare module '@tryghost/pretty-cli' {
    type LogFn = (...args: unknown[]) => void;
    export const ui: {
        log: {info: LogFn; ok: LogFn; warn: LogFn; error: LogFn};
    };
    export const Api: any;
    export const styles: any;
}

declare module '@tryghost/string' {
    export function slugify(input: string): string;
}

declare module 'update-notifier' {
    export default function updateNotifier(options: {pkg: {name: string; version: string}}): {
        notify(options?: {message?: string}): void;
    };
}

declare module 'fs-extra/esm' {
    export function readJSON(path: string): Promise<any>;
}
