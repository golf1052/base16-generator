const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { parseArgs } = require('util');

const REPO = path.resolve(__dirname, '../..');
const TEMPLATE = path.join(REPO, 'builder/templates/vscode/templates/default.mustache');
const VIEWPORT = { width: 1600, height: 1000 };

function loadConfig(argv) {
    const { values, positionals } = parseArgs({
        args: argv,
        allowPositionals: true,
        options: {
            vscode: { type: 'string', default: process.env.VSCODE_REPO },
            scheme: { type: 'string', default: 'ocean' },
            out: { type: 'string', default: path.join(os.tmpdir(), 'base16-theme-audit') },
            filter: { type: 'string' },
            base: { type: 'string' },
            help: { type: 'boolean', short: 'h', default: false }
        }
    });

    const themes = {};
    for (const variant of ['dark', 'light']) {
        themes[variant] = path.join(REPO, 'themes', `base16-${values.scheme}-${variant}.json`);
    }

    return {
        command: positionals[0] ?? 'all',
        help: values.help,
        vscode: values.vscode && path.resolve(values.vscode),
        out: path.resolve(values.out),
        filter: values.filter && new RegExp(values.filter),
        base: values.base,
        themes
    };
}

function requireFile(file, hint) {
    if (!fs.existsSync(file)) {
        throw new Error(`${file} does not exist. ${hint}`);
    }
    return file;
}

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeJson(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

function freePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            server.close(() => resolve(port));
        });
    });
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function withTimeout(promise, ms, what) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms / 1000}s`)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const children = new Set();

// Children are killed when this process exits so a failed run doesn't leave servers or windows behind.
function start(command, args, options) {
    const child = spawn(command, args, options);
    children.add(child);
    child.once('exit', () => children.delete(child));
    return child;
}

process.on('exit', () => children.forEach(child => child.kill()));
for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => process.exit(1));
}

module.exports = {
    REPO, TEMPLATE, VIEWPORT, loadConfig, requireFile, readJson, writeJson, freePort, sleep, withTimeout, start
};
