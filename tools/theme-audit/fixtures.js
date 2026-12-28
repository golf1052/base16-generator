const fs = require('fs');
const path = require('path');
const { stripVTControlCharacters } = require('util');
const { VIEWPORT, freePort, readJson, requireFile, start, withTimeout, writeJson } = require('./common');
const { clarity, collect, findEvidence, measureContrast } = require('./collect');

const WORKERS = 8;
const VARIANTS = { dark: 'Dark', light: 'Light' };

async function serve(config, name, themes) {
    const rspackDir = path.join(config.vscode, 'build/rspack');
    const cli = requireFile(path.join(rspackDir, 'node_modules/@rspack/cli/bin/rspack.js'),
        'Run the install step in the VS Code checkout.');
    const port = await freePort();
    const server = start(process.execPath, [cli, 'serve', '--config', path.join(__dirname, 'fixtures.rspack.mjs')], {
        cwd: rspackDir,
        env: {
            ...process.env,
            THEME_AUDIT_FIXTURES: JSON.stringify({ vscode: config.vscode, out: path.join(config.out, 'bundles', name), port, themes })
        }
    });

    let output = '';
    const ready = new Promise((resolve, reject) => {
        const read = chunk => {
            output += stripVTControlCharacters(chunk.toString());
            if (/compiled successfully|compiled with \d+ warning/.test(output)) {
                resolve();
            }
        };
        server.stdout.on('data', read);
        server.stderr.on('data', read);
        server.once('exit', () => reject(new Error(`The fixture server stopped:\n${output.slice(-3000)}`)));
    });
    await withTimeout(ready, 180000, 'Starting the fixture server').catch(error => {
        throw new Error(`${error.message}\n${output.slice(-3000)}`);
    });
    return { url: `http://localhost:${port}/___explorer?mode=headless`, stop: () => server.kill() };
}

async function launchBrowser(vscode) {
    const { chromium } = require(requireFile(path.join(vscode, 'node_modules/playwright-core'),
        'Run the install step in the VS Code checkout.'));
    for (const channel of [undefined, 'chrome', 'msedge']) {
        try {
            return await chromium.launch({ channel });
        } catch {
            // Not installed, try the next one.
        }
    }
    throw new Error('No browser found. Install Chrome or Edge, or run "npx playwright install chromium" in the VS Code checkout.');
}

async function openExplorer(browser, url) {
    const page = await browser.newPage({ viewport: VIEWPORT });
    await page.goto(url);
    await page.waitForFunction(() => window.__componentExplorer__, undefined, { timeout: 90000 });
    return page;
}

// Fixtures check their own layout to the pixel, which can fail in a browser other than the one VS Code pins. What they
// rendered still has the right colors, so that's a warning rather than an error.
async function render(page, fixture) {
    const result = await withTimeout(page.evaluate(id => window.__componentExplorer__.renderFixture(id), fixture), 15000, 'Rendering');
    return result?.hasError ? result.error?.message ?? 'Unknown problem' : undefined;
}

/** Renders VS Code's component fixtures and records what each color paints and how readable text is. */
async function runFixtures(config, { idByColor, files }) {
    console.log('Starting fixture servers...');
    const servers = [await serve(config, 'theme', config.themes), await serve(config, 'markers', files)];
    const browser = await launchBrowser(config.vscode);
    try {
        const [real, marker] = servers.map(s => s.url);
        const listing = await openExplorer(browser, real);
        const fixtures = (await listing.evaluate(() => window.__componentExplorer__.listFixtures()))
            .map(f => f.fixtureId)
            .filter(id => /\/(Dark|Light)$/.test(id) && (!config.filter || config.filter.test(id)));
        await listing.close();

        const backgrounds = {};
        for (const variant of Object.keys(VARIANTS)) {
            backgrounds[variant] = readJson(config.themes[variant]).colors['editor.background'];
        }

        const evidence = {};
        const contrast = [];
        const errors = [];
        const warnings = [];
        const queue = [...fixtures];
        let done = 0;
        const work = async () => {
            const open = () => Promise.all([openExplorer(browser, real), openExplorer(browser, marker)]);
            let pages = await open();
            for (let fixture; (fixture = queue.shift());) {
                const variant = fixture.endsWith('/Dark') ? 'dark' : 'light';
                try {
                    const [theme, markers] = await Promise.all(pages.map(async page => {
                        const message = await render(page, fixture);
                        if (message && page === pages[0]) {
                            warnings.push({ fixture, message });
                        }
                        return withTimeout(collect(page), 15000, 'Reading colors');
                    }));
                    for (const [id, found] of Object.entries(findEvidence(markers.paints, idByColor))) {
                        // Evidence is stored for the dark fixture since the report shows both variants of it.
                        if (variant === 'dark' && (!evidence[id] || clarity(found.rect) > clarity(evidence[id].rect))) {
                            evidence[id] = { ...found, source: fixture.replace(/\/Dark$/, '') };
                        }
                    }
                    contrast.push(...measureContrast(theme.texts, markers.texts, idByColor, backgrounds[variant])
                        .map(c => ({ ...c, variant, source: fixture.replace(/\/\w+$/, '') })));
                } catch (error) {
                    errors.push({ fixture, message: error.message.split('\n')[0] });
                    await Promise.all(pages.map(page => page.close().catch(() => { })));
                    pages = await open();
                }
                if (++done % 500 === 0) {
                    console.log(`  ${done} of ${fixtures.length} fixtures`);
                }
            }
            await Promise.all(pages.map(page => page.close()));
        };
        console.log(`Rendering ${fixtures.length} fixtures...`);
        await Promise.all(Array.from({ length: Math.min(WORKERS, fixtures.length) }, work));

        await takeScreenshots(config, browser, real, evidence, new Set(fixtures));
        writeJson(path.join(config.out, 'fixtures.json'), { count: fixtures.length, evidence, contrast, errors, warnings });
        console.log(`Rendered ${fixtures.length - errors.length} fixtures, ${warnings.length} with warnings. ${errors.length} failed.`);
    } finally {
        await browser.close();
        servers.forEach(server => server.stop());
    }
}

async function takeScreenshots(config, browser, url, evidence, fixtures) {
    const directory = path.join(config.out, 'screenshots/fixtures');
    fs.rmSync(directory, { recursive: true, force: true });
    fs.mkdirSync(directory, { recursive: true });

    const sources = [...new Set(Object.values(evidence).map(e => e.source))];
    const names = Object.fromEntries(sources.map((source, i) => [source, `fixtures/${i}`]));
    Object.values(evidence).forEach(e => { e.screenshot = names[e.source]; });

    console.log(`Taking screenshots of ${sources.length} fixtures...`);
    const page = await openExplorer(browser, url);
    for (const source of sources) {
        for (const [variant, label] of Object.entries(VARIANTS)) {
            const fixture = `${source}/${label}`;
            if (!fixtures.has(fixture)) {
                continue;
            }
            try {
                await render(page, fixture);
                await page.screenshot({ path: path.join(config.out, 'screenshots', `${names[source]}-${variant}.png`) });
            } catch (error) {
                console.log(`  No screenshot for ${fixture}: ${error.message.split('\n')[0]}`);
            }
        }
    }
}

module.exports = { runFixtures };
