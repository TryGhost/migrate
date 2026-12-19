import {glob, stat} from 'node:fs/promises';
import {basename, relative, resolve} from 'node:path';

export interface InputFile {
    path: string;
    name: string;
}

/**
 * Resolve an input path to the files a source reads: the file itself, or the files under a directory that match
 * `globPattern`, sorted by path so every read sees them in the same order. Hidden files are left out.
 *
 * Each file is `{path, name}`: `path` is absolute, and `name` is the file's base name, or for a directory its path
 * relative to that directory with `/` separators. A directory with no matching files gives an empty list.
 *
 * @param input - path to a file or a directory
 * @param globPattern - glob pattern for the files to read from a directory, such as `*.zip`
 */
const listInputFiles = async (input: string, globPattern: string): Promise<InputFile[]> => {
    const path = resolve(input);
    if (!(await stat(path)).isDirectory()) {
        return [{path, name: basename(path)}];
    }
    const paths: string[] = [];
    for await (const entry of glob(globPattern, {cwd: path, withFileTypes: true})) {
        const file = resolve(entry.parentPath, entry.name);
        let target: {isFile(): boolean} = entry;
        if (entry.isSymbolicLink()) {
            try {
                target = await stat(file);
            } catch {
                // Skip links whose targets cannot be resolved.
                continue;
            }
        }
        if (target.isFile()) {
            paths.push(file);
        }
    }
    paths.sort();
    return paths.map(file => ({path: file, name: relative(path, file).split('\\').join('/')}));
};

export {listInputFiles};
