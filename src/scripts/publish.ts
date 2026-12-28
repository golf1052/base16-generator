import * as child_process from 'child_process';
import * as fs from 'fs';
import * as path from 'path'
import { parseArgs } from 'util';

const REGISTRIES = ['vsce', 'ovsx'];

function main(): void {
    const only = getOnlyOption();
    const publishToVsce = only !== 'ovsx';
    const publishToOvsx = only !== 'vsce';

    const dir = path.resolve(__filename, '../../../..');
    const packageJson = JSON.parse(fs.readFileSync(path.resolve(dir, 'package.json'), 'utf8'));
    const version = packageJson.version;
    const packageFileName = `base16-generator-${version}.vsix`;

    // vsce makes its own package when publishing, so only ovsx needs these
    if (publishToOvsx) {
        try {
            fs.accessSync(path.resolve(dir, packageFileName));
        } catch {
            console.error(`${packageFileName} does not exist. Did you run "vsce package" first?`);
            process.exit(1);
        }

        if (!process.env.OVSX_TOKEN) {
            console.error('Open VSX token not set in environment variables. Please set OVSX_TOKEN.');
            process.exit(1);
        }
    }

    const options: child_process.ExecSyncOptionsWithStringEncoding = {
        cwd: dir,
        encoding: 'utf8'
    };

    if (publishToVsce) {
        try {
            child_process.execSync('vsce publish', options);
        } catch (err) {
            printError(err as Error);
        }
    }

    if (publishToOvsx) {
        try {
            child_process.execSync(`ovsx publish ${packageFileName} -p ${process.env.OVSX_TOKEN}`, options);
        } catch (err) {
            printError(err as Error);
        }
    }
}

function getOnlyOption(): string | undefined {
    let only: string | undefined;
    try {
        only = parseArgs({ options: { only: { type: 'string' } } }).values.only;
    } catch (err) {
        console.error((err as Error).message);
        process.exit(1);
    }

    if (only !== undefined && !REGISTRIES.includes(only)) {
        console.error(`Unknown registry "${only}". Use --only vsce or --only ovsx.`);
        process.exit(1);
    }
    return only;
}

function printError(err: Error): void {
    console.error(err.name);
    console.error(err.message);
    console.error(err.stack);
    process.exit(1);
}

main();
