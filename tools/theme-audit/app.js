const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { VIEWPORT, freePort, readJson, requireFile, sleep, start, withTimeout, writeJson } = require('./common');
const { collect, findEvidence, findPixelEvidence, measureContrast } = require('./collect');
const { createConflict, createHistory } = require('./workspaces');
const { groups } = require('./scenarios');

const SCENARIO_TIMEOUT = 45000;
const EXTENSION_ID = { publisher: 'base16', name: 'theme-audit' };

// Turns off anything that would open windows, reach the network, or ask questions, and turns on optional UI.
const SETTINGS = {
    'workbench.startupEditor': 'none',
    'workbench.reduceMotion': 'on',
    'workbench.cloudChanges.autoResume': 'off',
    'window.dialogStyle': 'custom',
    'window.titleBarStyle': 'custom',
    'window.restoreWindows': 'none',
    'window.autoDetectColorScheme': false,
    'security.workspace.trust.enabled': false,
    'telemetry.telemetryLevel': 'off',
    'update.mode': 'none',
    'extensions.autoUpdate': false,
    'extensions.autoCheckUpdates': false,
    'files.hotExit': 'off',
    'git.autofetch': false,
    'git.openRepositoryInParentFolders': 'never',
    'git.blame.editorDecoration.enabled': true,
    'debug.javascript.autoAttachFilter': 'disabled',
    'debug.inlineValues': 'on',
    'debug.showVariableTypes': true,
    'diffEditor.experimental.showMoves': true,
    'diffEditor.hideUnchangedRegions.enabled': true,
    'editor.accessibilitySupport': 'off',
    'editor.linkedEditing': true,
    'editor.renderWhitespace': 'all',
    'editor.rulers': [80],
    'terminal.integrated.stickyScroll.enabled': true
};

function findExecutable(vscode) {
    const { nameShort, applicationName } = readJson(path.join(vscode, 'product.json'));
    const electron = path.join(vscode, '.build/electron');
    const file = {
        win32: path.join(electron, `${nameShort}.exe`),
        darwin: path.join(electron, `${nameShort}.app/Contents/MacOS/${nameShort}`)
    }[process.platform] ?? path.join(electron, applicationName);
    const hint = 'Build VS Code and start it once with scripts/code.bat or scripts/code.sh.';
    requireFile(path.join(vscode, 'out/main.js'), hint);
    return requireFile(file, hint);
}

function createExtension(directory, themes, settings) {
    fs.mkdirSync(path.join(directory, 'themes'), { recursive: true });
    fs.copyFileSync(path.join(__dirname, 'extension.js'), path.join(directory, 'extension.js'));
    writeJson(path.join(directory, 'config.json'), { ...settings, scenarios: path.join(__dirname, 'scenarios.js') });
    for (const { file, source } of themes) {
        fs.copyFileSync(source, path.join(directory, file));
    }
    writeJson(path.join(directory, 'package.json'), {
        ...EXTENSION_ID,
        version: '0.0.1',
        engines: { vscode: '^1.80.0' },
        main: './extension.js',
        activationEvents: ['*'],
        enabledApiProposals: ['commentsDraftState'],
        contributes: {
            themes: themes.map(({ label, variant, file }) => ({ label, uiTheme: variant === 'dark' ? 'vs-dark' : 'vs', path: `./${file}` })),
            commands: [{ command: 'audit.noop', title: 'Theme Audit: Do Nothing' }],
            views: { explorer: [{ id: 'audit.tree', name: 'Audit Tree' }] },
            notebooks: [{ type: 'audit-notebook', displayName: 'Audit', selector: [{ filenamePattern: '*.audit-notebook' }] }],
            walkthroughs: [{
                id: 'walkthrough', title: 'Audit walkthrough', description: 'Description',
                steps: [1, 2].map(n => ({
                    id: `step${n}`, title: `Step ${n}`, description: 'Do a thing\n[Run](command:audit.noop)', media: { markdown: 'step.md' }
                }))
            }]
        }
    });
    fs.writeFileSync(path.join(directory, 'step.md'), '# Step\n\nText\n');
}

async function launch(config, { workspace, profile, extension, extensionPort, token }) {
    const debugPort = await freePort();
    const env = { ...process.env, NODE_ENV: 'development', VSCODE_DEV: '1', VSCODE_CLI: '1' };
    // Set when running from a VS Code terminal or task, and would make Electron behave as plain Node.
    delete env.ELECTRON_RUN_AS_NODE;

    const userData = path.join(config.out, 'app/user-data');
    writeJson(path.join(userData, 'User/settings.json'), SETTINGS);
    const app = start(findExecutable(config.vscode), [
        '.',
        workspace,
        `--user-data-dir=${userData}`,
        `--extensions-dir=${path.join(config.out, 'app/extensions')}`,
        `--extensionDevelopmentPath=${extension}`,
        `--remote-debugging-port=${debugPort}`,
        ...(profile ? [`--profile=${profile}`] : []),
        // Markers have to reach the screen exactly, whatever color profile the monitor uses.
        '--force-color-profile=srgb',
        '--disable-extension=vscode.vscode-api-tests',
        '--force-disable-user-env',
        '--skip-welcome',
        '--skip-release-notes',
        '--disable-updates'
    ], { cwd: config.vscode, env, stdio: 'ignore' });

    const send = async (action, options = {}) => {
        const response = await fetch(`http://127.0.0.1:${extensionPort}`, {
            method: 'POST', headers: { 'x-audit-token': token }, body: JSON.stringify({ action, ...options })
        });
        const { error, result } = await response.json();
        if (error) {
            throw new Error(error.split('\n').slice(0, 3).join(' '));
        }
        return result;
    };

    const waitForExtension = async () => {
        while (app.exitCode === null) {
            try {
                return await send('ping');
            } catch {
                await sleep(500);
            }
        }
        throw new Error('VS Code closed before it was ready.');
    };
    const version = await withTimeout(waitForExtension(), 120000, 'Starting VS Code');

    const { chromium } = require(path.join(config.vscode, 'node_modules/playwright-core'));
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`);
    const page = browser.contexts().flatMap(context => context.pages()).find(p => /workbench/.test(p.url()));
    await page.setViewportSize(VIEWPORT);
    await sleep(3000);

    const stop = async () => {
        await browser.close();
        if (app.exitCode === null) {
            const exited = new Promise(resolve => app.once('exit', resolve));
            app.kill();
            await exited;
        }
        // Windows takes a moment to release the user data directory.
        await sleep(2000);
    };
    return { page, send, stop, version };
}

/** Opens each scenario in VS Code and records what each color paints and how readable text is. */
async function runApp(config, { idByColor, checkIdByColor, files, checkFile }) {
    const work = path.join(config.out, 'app');
    const workspaces = { conflict: path.join(work, 'conflict'), history: path.join(work, 'history') };
    workspaces.profile = workspaces.history;
    fs.rmSync(work, { recursive: true, force: true });
    fs.mkdirSync(work, { recursive: true });
    const emptyConfig = path.join(work, 'gitconfig');
    fs.writeFileSync(emptyConfig, '');
    createConflict(workspaces.conflict, emptyConfig);
    createHistory(workspaces.history, emptyConfig);

    const themes = [
        { label: 'Audit dark', variant: 'dark', file: 'themes/dark.json', source: config.themes.dark },
        { label: 'Audit light', variant: 'light', file: 'themes/light.json', source: config.themes.light },
        { label: 'Audit marker', variant: 'dark', file: 'themes/marker.json', source: files.dark },
        { label: 'Audit check', variant: 'dark', file: 'themes/check.json', source: checkFile }
    ];
    const token = crypto.randomUUID();
    const extensionPort = await freePort();
    const extension = path.join(work, 'extension');
    createExtension(extension, themes, { token, port: extensionPort });
    const editorBackground = Object.fromEntries(themes.map(t => [t.label, readJson(t.source).colors['editor.background']]));

    const resultFile = path.join(config.out, 'app.json');
    // A filtered run only replaces the scenarios it ran.
    const results = config.filter && fs.existsSync(resultFile) ? readJson(resultFile) : {};
    fs.mkdirSync(path.join(config.out, 'screenshots/app'), { recursive: true });

    let failures = 0;
    for (const [group, scenarios] of Object.entries(groups)) {
        const selected = scenarios.filter(s => !config.filter || config.filter.test(s.name));
        if (!selected.length) {
            continue;
        }
        const app = await launch(config, {
            workspace: workspaces[group], profile: group === 'profile' ? 'Work' : undefined, extension, extensionPort, token
        });
        console.log(`Running ${selected.length} scenarios in VS Code ${app.version} (${group})...`);
        try {
            for (const scenario of selected) {
                try {
                    results[scenario.name] = await runScenario(config, app, scenario, { editorBackground, idByColor, checkIdByColor });
                } catch (error) {
                    failures++;
                    console.log(`  ${scenario.name} failed: ${error.message.split('\n')[0]}`);
                }
                writeJson(resultFile, results);
            }
        } finally {
            await app.stop();
        }
    }
    console.log(`Finished with ${failures} failed scenarios.`);
}

async function runScenario(config, { page, send }, scenario, { editorBackground, idByColor, checkIdByColor }) {
    const { name } = scenario;
    const screenshot = `app/${name}`;
    const step = which => withTimeout(send('scenario', { name, step: which }), SCENARIO_TIMEOUT, `The ${which} step`);

    const applyTheme = async label => {
        await send('theme', { theme: label });
        await page.waitForFunction(expected => getComputedStyle(document.querySelector('.monaco-workbench'))
            .getPropertyValue('--vscode-editor-background').trim() === expected, editorBackground[label], { timeout: 20000 });
        await sleep(700);
        await scenario.afterTheme?.(page);
    };

    await page.keyboard.press('Escape');
    await applyTheme('Audit dark');
    try {
        await step('setup');
        await scenario.page?.(page);
        await scenario.afterTheme?.(page);

        const capture = async variant => {
            const label = `Audit ${variant}`;
            await applyTheme(label);
            const png = await page.screenshot({ path: path.join(config.out, 'screenshots', `${screenshot}-${variant}.png`) });
            return { ...await collect(page), png, background: editorBackground[label] };
        };
        const dark = await capture('dark');
        await applyTheme('Audit marker');
        const marker = await collect(page);
        const markerPng = await page.screenshot();
        await applyTheme('Audit check');
        const checkPng = await page.screenshot();
        const light = await capture('light');

        const contrast = Object.entries({ dark, light }).flatMap(([variant, { texts, background }]) =>
            measureContrast(texts, marker.texts, idByColor, background).map(c => ({ ...c, variant })));
        const evidence = {
            ...findPixelEvidence({ png: markerPng, idByColor }, { png: checkPng, idByColor: checkIdByColor }),
            ...findEvidence(marker.paints, idByColor)
        };
        return { mock: !!scenario.mock, screenshot, evidence, contrast };
    } finally {
        await page.keyboard.press('Escape');
        await step('cleanup');
    }
}

module.exports = { runApp };
