// Wraps VS Code's own component fixture config, replacing the two default themes that fixtures render with.
import { createRequire } from 'module';
import path from 'path';
import { pathToFileURL } from 'url';

const { vscode, out, port, themes } = JSON.parse(process.env.THEME_AUDIT_FIXTURES);
const rspackDir = path.join(vscode, 'build/rspack');
const { default: base } = await import(pathToFileURL(path.join(rspackDir, 'rspack.serve-out.config.mts')).href);
const { rspack } = createRequire(path.join(rspackDir, 'package.json'))('@rspack/core');

const replaceTheme = (request, file) => new rspack.NormalModuleReplacementPlugin(request, resource => {
    resource.request = file;
});

export default {
    ...base,
    output: { ...base.output, path: out },
    module: {
        ...base.module,
        rules: [...base.module.rules, { include: [themes.dark, themes.light], type: 'asset/source' }]
    },
    plugins: [
        ...base.plugins,
        replaceTheme(/theme-defaults\/themes\/2026-dark\.json$/, themes.dark),
        replaceTheme(/theme-defaults\/themes\/light_modern\.json$/, themes.light)
    ],
    devServer: { ...base.devServer, port }
};
