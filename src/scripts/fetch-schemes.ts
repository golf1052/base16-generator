import * as child_process from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';

const SCHEMES_REPOSITORY = 'https://github.com/tinted-theming/schemes.git';

// Schemes whose names would clash with the dark or light version that we generate from another scheme.
const RENAMED_SCHEMES: { [file: string]: { file: string, name: string } } = {
    // This is a black version of OneDark, which we already publish as OneDark Dark.
    'onedark-dark': { file: 'onedark-black', name: 'OneDark Black' }
};

/**
 * Downloads the latest schemes and converts them to the older format that base16-builder supports. base16-builder can
 * download schemes itself but it uses a repository that was archived in 2023.
 */
export function mainWithDir(workingDirectory: string, schemesDirectory: string): void {
    const repositoryDirectory = path.join(workingDirectory, 'tinted-schemes');
    child_process.execFileSync('git', ['clone', '--quiet', '--depth', '1', SCHEMES_REPOSITORY, repositoryDirectory]);

    fs.mkdirSync(schemesDirectory, { recursive: true });
    const base16Directory = path.join(repositoryDirectory, 'base16');
    const files = fs.readdirSync(base16Directory).filter(f => /\.ya?ml$/.test(f));
    files.forEach(file => {
        const scheme: any = yaml.load(fs.readFileSync(path.join(base16Directory, file), 'utf8'));
        const fileName = path.parse(file).name;
        const renamed = RENAMED_SCHEMES[fileName];
        const converted: any = {
            scheme: renamed?.name ?? scheme.name,
            author: scheme.author
        };
        Object.keys(scheme.palette).forEach(base => {
            converted[base] = scheme.palette[base].replace('#', '');
        });
        fs.writeFileSync(path.join(schemesDirectory, `${renamed?.file ?? fileName}.yaml`), yaml.dump(converted));
    });
    console.log(`Downloaded ${files.length} schemes`);
}
