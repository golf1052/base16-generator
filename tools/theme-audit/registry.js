const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const jsonc = require('jsonc-parser');
const { TEMPLATE, readJson, requireFile } = require('./common');

/**
 * Finds every color VS Code registers, from `registerColor` calls and from built-in extension manifests.
 *
 * @returns {Record<string, { file: string, constant?: string, description: string, deprecated: boolean,
 *   defaults: { dark: object, light: object } }>}
 */
function readRegistry(vscode) {
    const ts = require(requireFile(path.join(vscode, 'node_modules/typescript'), 'Run the install step in the VS Code checkout.'));
    const git = (...args) => execFileSync('git', args, { cwd: vscode, encoding: 'utf8', maxBuffer: 1e8 }).trim().split('\n');
    const registry = {};

    for (const file of git('grep', '-l', 'registerColor(', '--', 'src').filter(f => !f.includes('/test/'))) {
        const source = ts.createSourceFile(file, fs.readFileSync(path.join(vscode, file), 'utf8'), ts.ScriptTarget.Latest, true);
        const visit = node => {
            const [id, defaults, description, , deprecation] = node.arguments ?? [];
            if (ts.isCallExpression(node) && /registerColor$/.test(node.expression.getText()) && id && ts.isStringLiteralLike(id)) {
                registry[id.text] = {
                    file,
                    constant: constantName(ts, node),
                    description: descriptionText(ts, description),
                    deprecated: !!deprecation,
                    defaults: { dark: describe(ts, pick(ts, defaults, 'dark')), light: describe(ts, pick(ts, defaults, 'light')) }
                };
            }
            ts.forEachChild(node, visit);
        };
        visit(source);
    }

    // These are registered in a loop, so their ids aren't string literals.
    const ansi = ['Black', 'Red', 'Green', 'Yellow', 'Blue', 'Magenta', 'Cyan', 'White'];
    for (const id of ansi.flatMap(name => [`terminal.ansi${name}`, `terminal.ansiBright${name}`])) {
        registry[id] = literal('src/vs/workbench/contrib/terminal/common/terminalColorRegistry.ts', 'ANSI color in the terminal.');
    }

    for (const file of git('ls-files', 'extensions/*/package.json')) {
        for (const color of readJson(path.join(vscode, file)).contributes?.colors ?? []) {
            registry[color.id] = literal(file, color.description);
        }
    }
    return registry;
}

const literal = (file, description) => ({
    file, description, deprecated: false, defaults: { dark: { kind: 'value' }, light: { kind: 'value' } }
});

function constantName(ts, node) {
    let parent = node.parent;
    while (parent && !ts.isVariableDeclaration(parent) && !ts.isStatement(parent)) {
        parent = parent.parent;
    }
    return parent && ts.isVariableDeclaration(parent) ? parent.name.getText() : undefined;
}

function descriptionText(ts, node) {
    if (!node) {
        return '';
    }
    const text = ts.isCallExpression(node) ? node.arguments[1] : node;
    return text && ts.isStringLiteralLike(text) ? text.text : node.getText();
}

function pick(ts, node, variant) {
    if (node && ts.isObjectLiteralExpression(node)) {
        return node.properties.find(p => p.name?.getText() === variant)?.initializer ?? node;
    }
    return node;
}

// Reduces a default to what matters here: nothing, a fixed value, or something derived from other colors.
function describe(ts, node) {
    if (!node || node.kind === ts.SyntaxKind.NullKeyword) {
        return { kind: 'none' };
    }
    if (ts.isIdentifier(node)) {
        return { kind: 'constant', name: node.text };
    }
    if (ts.isStringLiteralLike(node)) {
        return node.text.startsWith('#') ? { kind: 'value' } : { kind: 'id', id: node.text };
    }
    if (ts.isCallExpression(node)) {
        const name = node.expression.getText();
        if (/^(transparent|darken|lighten|opaque)$/.test(name)) {
            return { kind: 'any', of: [describe(ts, node.arguments[0])] };
        }
        if (name === 'oneOf') {
            return { kind: 'any', of: node.arguments.map(a => describe(ts, a)) };
        }
    }
    return { kind: 'value' };
}

/** Looks up which registered colors a default is derived from. */
function parents(registry, id, variant) {
    const byConstant = constants(registry);
    const collect = d => d.kind === 'constant' ? [byConstant[d.name]].filter(Boolean)
        : d.kind === 'id' ? [d.id].filter(i => registry[i])
            : d.kind === 'any' ? d.of.flatMap(collect) : [];
    return collect(registry[id].defaults[variant]);
}

const constantCache = new WeakMap();
function constants(registry) {
    if (!constantCache.has(registry)) {
        constantCache.set(registry, Object.fromEntries(
            Object.entries(registry).filter(([, c]) => c.constant).map(([id, c]) => [c.constant, id])));
    }
    return constantCache.get(registry);
}

/**
 * Whether a color has any value once the theme is applied. Giving a value to a color that normally has none would add
 * borders and backgrounds that users never see.
 */
function hasValue(registry, themeColors, id, variant, visiting = new Set()) {
    if (themeColors[id]) {
        return true;
    }
    if (!registry[id] || visiting.has(id)) {
        return false;
    }
    visiting.add(id);
    const byConstant = constants(registry);
    const check = d => {
        switch (d.kind) {
            case 'none': return false;
            case 'value': return true;
            case 'any': return d.of.some(check);
            case 'id': return hasValue(registry, themeColors, d.id, variant, visiting);
            // Constants that aren't registered colors are plain values defined next to the registration.
            case 'constant': return byConstant[d.name] ? hasValue(registry, themeColors, byConstant[d.name], variant, visiting) : true;
        }
    };
    return check(registry[id].defaults[variant]);
}

/** Reads which color ids the template sets, and which it lists but leaves commented out. */
function readTemplate() {
    const text = fs.readFileSync(TEMPLATE, 'utf8');
    const active = new Set(Object.keys(jsonc.parse(text).colors));
    const listed = [...text.split('"tokenColors"')[0].matchAll(/^\s*\/\/\s*"([\w.]+)":/gm)].map(match => match[1]);
    return { active, commented: new Set(listed.filter(id => !active.has(id))) };
}

function printMissingColors(vscode) {
    const registry = readRegistry(vscode);
    const { active, commented } = readTemplate();
    const known = id => active.has(id) || commented.has(id);
    const print = (title, ids, detail = () => '') => {
        console.log(`\n${title} (${ids.length})`);
        ids.forEach(id => console.log(`  ${id}${detail(id)}`));
    };

    const byFile = {};
    const missing = Object.keys(registry).filter(id => !known(id) && !registry[id].deprecated);
    missing.forEach(id => (byFile[registry[id].file] ??= []).push(id));
    console.log(`VS Code registers ${Object.keys(registry).length} colors. ` +
        `The template sets ${active.size} and lists another ${commented.size} commented out.`);
    console.log(`\nNot in the template (${missing.length})`);
    for (const [file, ids] of Object.entries(byFile)) {
        console.log(`  ${file}`);
        ids.forEach(id => console.log(`    ${id}: ${registry[id].description}`));
    }
    print('In the template but deprecated by VS Code', [...active, ...commented].filter(id => registry[id]?.deprecated));
    print('In the template but no longer registered', [...active, ...commented].filter(id => !registry[id]));
}

module.exports = { readRegistry, parents, hasValue, printMissingColors };
