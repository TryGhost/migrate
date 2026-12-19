declare module '@tryghost/errors' {
    class GhostError extends Error {
        constructor(options: {message: string; context?: unknown; error?: unknown});
        errorType: string;
        [key: string]: any;
    }
    const _default: {
        InternalServerError: typeof GhostError;
        NotFoundError: typeof GhostError;
    };
    export default _default;
}

declare module '@tryghost/string' {
    export function slugify(input: string): string;
}

declare module '@tryghost/zip' {
    const _default: {
        compress(folderToZip: string, destination: string): Promise<{path: string; size: number}>;
    };
    export default _default;
}

declare module '@tryghost/image-transform' {
    const _default: {
        canTransformToFormat(format: string): boolean;
        generateOriginalImageName(path: string): string;
        resizeFromBuffer(data: Buffer, options: {width: number}): Promise<Buffer>;
    };
    export default _default;
}

declare module 'adm-zip' {
    interface AdmZipEntry {
        entryName: string;
        isDirectory: boolean;
        getData(): Buffer;
    }
    interface AdmZipInstance {
        getEntries(): AdmZipEntry[];
    }
    interface AdmZip extends AdmZipInstance {
        addFile(entryName: string, content: Buffer): void;
        addLocalFile(localPath: string, zipPath?: string, zipName?: string): void;
        toBuffer(): Buffer;
    }
    const AdmZip: {
        (input?: string | Buffer): AdmZip;
        new (input?: string | Buffer): AdmZip;
    };
    export default AdmZip;
}

declare module 'yauzl' {
    import type {Readable} from 'node:stream';

    interface Entry {
        fileName: string;
        uncompressedSize: number;
    }
    interface ZipFile {
        eachEntry(): AsyncIterable<Entry>;
        openReadStreamPromise(entry: Entry): Promise<Readable>;
        close(): void;
    }
    const _default: {
        openPromise(path: string, options: {autoClose: boolean; validateEntrySizes: boolean}): Promise<ZipFile>;
    };
    export default _default;
    export type {Entry, ZipFile};
}

declare module 'fs-extra' {
    export function ensureDirSync(path: string): void;
    export function ensureFileSync(path: string): void;
    export function remove(path: string): Promise<void>;
}

declare module 'fs-extra/esm' {
    export function readJson(path: string): Promise<any>;
    export function outputJson(path: string, data: unknown, options?: {spaces?: number}): Promise<void>;
    export function outputJsonSync(path: string, data: unknown, options?: {spaces?: number}): void;
    export function outputFile(path: string, data: string | NodeJS.ArrayBufferView): Promise<void>;
    export function mkdirpSync(path: string): void;
    export function ensureDirSync(path: string): void;
    export function remove(path: string): Promise<void>;
}
