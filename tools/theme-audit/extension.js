// Runs inside VS Code. Performs the VS Code side of each scenario when the audit asks for it.
const http = require('http');
const path = require('path');
const vscode = require('vscode');
const { token, port, scenarios } = require('./config.json');

const { groups } = require(scenarios);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const helpers = {
    vscode,
    sleep,
    // Things that scenarios create once and reuse.
    store: {},
    uri: file => vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri, file),
    path: file => path.join(vscode.workspace.workspaceFolders[0].uri.fsPath, file),
    run: (command, ...args) => vscode.commands.executeCommand(command, ...args),
    configure: (name, value) => vscode.workspace.getConfiguration().update(name, value, vscode.ConfigurationTarget.Global),
    async open(file, options) {
        const document = await vscode.workspace.openTextDocument(typeof file === 'string' ? helpers.uri(file) : file);
        const editor = await vscode.window.showTextDocument(document, { preview: false, ...options });
        await sleep(800);
        return editor;
    },
    async openAt(file, line, start, end = start) {
        const editor = await helpers.open(file);
        editor.selection = new vscode.Selection(line, start, line, end);
        await sleep(300);
        return editor;
    },
    // Reverts instead of closing so that VS Code never asks whether to save.
    async closeEditors() {
        for (let i = 0; i < 60 && vscode.window.tabGroups.all.some(group => group.tabs.length); i++) {
            await helpers.run('workbench.action.revertAndCloseActiveEditor');
            await sleep(60);
        }
    }
};

const actions = {
    ping: () => vscode.version,
    theme: ({ theme }) => helpers.configure('workbench.colorTheme', theme),
    scenario: ({ name, step }) => Object.values(groups).flat().find(s => s.name === name)[step]?.(helpers)
};

exports.activate = context => {
    const server = http.createServer((request, response) => {
        // Any web page can reach a local port, so ignore requests that don't come from the audit.
        if (request.headers['x-audit-token'] !== token) {
            response.writeHead(403).end();
            return;
        }
        let body = '';
        request.on('data', chunk => { body += chunk; });
        request.on('end', async () => {
            try {
                const { action, ...options } = JSON.parse(body);
                const result = await actions[action](options);
                response.end(JSON.stringify({ result: typeof result === 'string' ? result : undefined }));
            } catch (error) {
                response.end(JSON.stringify({ error: String(error?.stack ?? error) }));
            }
        });
    });
    server.listen(port, '127.0.0.1');
    context.subscriptions.push({ dispose: () => server.close() });
};
