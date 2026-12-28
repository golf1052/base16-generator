const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { REPO, readJson } = require('./common');
const { clarity } = require('./collect');
const { parents } = require('./registry');

// WCAG asks for 4.5, but many base16 palettes can't reach that. Below this, text is hard to read.
const MIN_CONTRAST = 3;
const CROP = { width: 300, height: 140 };

/** Combines the results of the fixtures and the app into report.html and a summary on the console. */
function writeReport(config, registry) {
    const load = name => {
        const file = path.join(config.out, name);
        return fs.existsSync(file) ? readJson(file) : undefined;
    };
    const fixtures = load('fixtures.json');
    const app = load('app.json');
    if (!fixtures && !app) {
        throw new Error(`There are no results in ${config.out}. Run the audit first.`);
    }

    const themes = { dark: readJson(config.themes.dark).colors, light: readJson(config.themes.light).colors };
    const { seen, mocked } = mergeEvidence(fixtures, app);
    const ids = selectColors(config, themes.dark);
    const groups = {
        'Seen in VS Code': [],
        'Seen only through colors that inherit it': [],
        'Seen only in mock elements': [],
        'Not seen': []
    };
    for (const id of ids) {
        const heir = seen[id] ? undefined : findHeir(registry, themes.dark, id, seen);
        const [group, evidence, note] = seen[id] ? ['Seen in VS Code', seen[id]]
            : heir ? ['Seen only through colors that inherit it', seen[heir], `through ${heir}`]
                : mocked[id] ? ['Seen only in mock elements', mocked[id]]
                    : ['Not seen'];
        groups[group].push({ id, evidence, note });
    }

    const contrast = summarizeContrast([
        ...fixtures?.contrast ?? [],
        ...Object.entries(app ?? {}).flatMap(([source, { mock, contrast }]) => mock ? [] : contrast.map(c => ({ ...c, source })))
    ]);

    const file = path.join(config.out, 'report.html');
    fs.writeFileSync(file, renderReport(config, registry, themes, groups, contrast));

    console.log(`\n${ids.length} colors checked${config.base ? ` that changed since ${config.base}` : ''}:`);
    Object.entries(groups).forEach(([name, items]) => console.log(`  ${name}: ${items.length}`));
    console.log(`  Text with contrast below ${MIN_CONTRAST}: ${contrast.length} color pairs`);
    if (!fixtures || !app) {
        console.log(`Only the ${fixtures ? 'fixtures' : 'app'} results are included. Run "${fixtures ? 'app' : 'fixtures'}" for the rest.`);
    }
    console.log(`Report: ${file}`);
}

function mergeEvidence(fixtures, app = {}) {
    const seen = {};
    const mocked = {};
    const add = (target, evidence) => Object.entries(evidence).forEach(([id, found]) => {
        if (!target[id] || clarity(found.rect) > clarity(target[id].rect)) {
            target[id] = found;
        }
    });
    for (const [source, { mock, screenshot, evidence }] of Object.entries(app)) {
        const labelled = Object.entries(evidence).map(([id, found]) => [id, { ...found, screenshot, source }]);
        add(mock ? mocked : seen, Object.fromEntries(labelled));
    }
    // The app shows colors in context, so fixtures only fill in what it doesn't reach.
    const missing = Object.entries(fixtures?.evidence ?? {}).filter(([id]) => !seen[id]);
    add(seen, Object.fromEntries(missing));
    return { seen, mocked };
}

function selectColors(config, colors) {
    if (!config.base) {
        return Object.keys(colors);
    }
    const file = path.relative(REPO, config.themes.dark).replaceAll('\\', '/');
    const before = JSON.parse(execFileSync('git', ['show', `${config.base}:${file}`], {
        cwd: REPO, encoding: 'utf8', maxBuffer: 1e8
    })).colors;
    return Object.keys(colors).filter(id => colors[id] !== before[id]);
}

// The marker theme sets inherited colors directly, which hides the color they normally get their value from.
function findHeir(registry, themeColors, id, seen) {
    const queue = [id];
    const visited = new Set(queue);
    for (let current; (current = queue.shift());) {
        for (const child of Object.keys(registry)) {
            if (visited.has(child) || themeColors[child] || !parents(registry, child, 'dark').includes(current)) {
                continue;
            }
            if (seen[child]) {
                return child;
            }
            visited.add(child);
            queue.push(child);
        }
    }
}

function summarizeContrast(measurements) {
    const pairs = {};
    for (const { foreground, background, variant, ratio, text, source } of measurements) {
        const pair = pairs[`${foreground}|${background}|${variant}`] ??= { foreground, background, variant, ratios: [], lowest: Infinity };
        pair.ratios.push(ratio);
        if (ratio < pair.lowest) {
            Object.assign(pair, { lowest: ratio, text, source });
        }
    }
    // The median ignores text that only looks unreadable because something else is drawn behind it.
    return Object.values(pairs)
        .map(pair => ({ ...pair, ratio: pair.ratios.sort((a, b) => a - b)[pair.ratios.length >> 1], count: pair.ratios.length }))
        .filter(pair => pair.ratio < MIN_CONTRAST)
        .sort((a, b) => a.ratio - b.ratio);
}

const escapeHtml = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function renderReport(config, registry, themes, groups, contrast) {
    const sections = Object.entries(groups).filter(([, items]) => items.length).map(([name, items]) => `
        <h2>${name} (${items.length})</h2>
        <div class="colors">${items.map(item => renderColor(config, registry, themes, item)).join('')}</div>`);

    const rows = contrast.map(pair => `
        <tr><td>${pair.ratio.toFixed(1)}</td><td>${pair.variant}</td><td>${pair.foreground}</td><td>${pair.background}</td>
        <td>${pair.count}</td><td>${escapeHtml(pair.text)}</td><td>${escapeHtml(pair.source)}</td></tr>`);

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <title>Theme audit</title>
    <style>
        body { font: 13px system-ui, sans-serif; margin: 24px; color: #222; background: #fff; }
        .colors { display: flex; flex-wrap: wrap; gap: 16px; }
        .color { width: ${CROP.width * 2 + 8}px; }
        .crop { display: inline-block; position: relative; overflow: hidden; background-repeat: no-repeat;
            width: ${CROP.width}px; height: ${CROP.height}px; }
        .crop i { position: absolute; outline: 1px dashed #f0f; }
        .swatch { display: inline-block; width: 12px; height: 12px; border: 1px solid #999; vertical-align: -2px; }
        small { color: #666; }
        td, th { text-align: left; padding: 3px 12px 3px 0; border-bottom: 1px solid #ddd; }
    </style>
</head>
<body>
    <h1>Theme audit</h1>
    <p>${escapeHtml(path.basename(config.themes.dark))} and ${escapeHtml(path.basename(config.themes.light))}.
    The dashed outline marks what the color paints.</p>
    <nav><a href="#contrast">Low contrast text (${contrast.length})</a></nav>
    ${sections.join('')}
    <h2 id="contrast">Text with contrast below ${MIN_CONTRAST} (${contrast.length})</h2>
    <table>
        <tr><th>Contrast</th><th>Theme</th><th>Text color</th><th>Background color</th><th>Times</th><th>Example</th><th>Where</th></tr>
        ${rows.join('')}
    </table>
</body>
</html>
`;
}

function renderColor(config, registry, themes, { id, evidence, note }) {
    const swatches = ['dark', 'light'].map(variant => themes[variant][id])
        .map(value => `<span class="swatch" style="background: ${value}"></span> ${value}`).join(' ');
    const details = evidence ? [note, evidence.property, evidence.source].filter(Boolean).join(' · ')
        : registry[id]?.description ?? 'No longer registered by VS Code';
    const crops = evidence?.screenshot ? ['dark', 'light'].map(variant => renderCrop(config, evidence, variant)).join(' ') : '';
    return `<div class="color"><b>${id}</b> ${swatches}<br><small>${escapeHtml(details)}</small><br>${crops}</div>`;
}

function renderCrop(config, { screenshot, rect: [x, y, width, height] }, variant) {
    const image = `screenshots/${screenshot}-${variant}.png`;
    if (!fs.existsSync(path.join(config.out, image))) {
        return '';
    }
    // Large elements are cropped around their top left corner.
    const left = Math.max(0, Math.round(x + Math.min(width, 260) / 2 - CROP.width / 2));
    const top = Math.max(0, Math.round(y + Math.min(height, 110) / 2 - CROP.height / 2));
    const outline = `left: ${x - left}px; top: ${y - top}px; width: ${width}px; height: ${height}px`;
    return `<span class="crop" style="background-image: url('${image}'); background-position: -${left}px -${top}px">` +
        `<i style="${outline}"></i></span>`;
}

module.exports = { writeReport };
