const { loadConfig, requireFile } = require('./common');
const { runApp } = require('./app');
const { runFixtures } = require('./fixtures');
const { writeMarkerThemes } = require('./markers');
const { printMissingColors, readRegistry } = require('./registry');
const { writeReport } = require('./report');

const USAGE = `Usage: npm run theme-audit -- [command] [options]

Commands:
  colors    List colors that VS Code registers but the template doesn't mention
  fixtures  Check colors in VS Code's component fixtures
  app       Check colors in VS Code itself
  report    Write the report again from earlier results
  all       Run fixtures, app, and report (default)

Options:
  --vscode <path>    VS Code checkout, installed and built. Defaults to the VSCODE_REPO environment variable
  --scheme <name>    Scheme to check, such as ocean. It needs a dark and a light theme. Defaults to ocean
  --base <ref>       Only report colors that changed since this git ref
  --filter <regex>   Only run matching fixtures or scenarios
  --out <path>       Where to write results. Defaults to a directory in the system temp directory
`;

async function main() {
    const config = loadConfig(process.argv.slice(2));
    const commands = ['colors', 'fixtures', 'app', 'report', 'all'];
    if (config.help || !commands.includes(config.command)) {
        console.log(USAGE);
        process.exitCode = config.help ? 0 : 1;
        return;
    }
    if (!config.vscode) {
        throw new Error('Pass --vscode <path> or set VSCODE_REPO to a VS Code checkout.');
    }
    requireFile(config.vscode, 'Check the path to the VS Code checkout.');

    if (config.command === 'colors') {
        printMissingColors(config.vscode);
        return;
    }

    Object.values(config.themes).forEach(file => requireFile(file, 'Check the scheme name, or build the themes first.'));
    const registry = readRegistry(config.vscode);
    const markers = writeMarkerThemes(config, registry);
    if (['fixtures', 'all'].includes(config.command)) {
        await runFixtures(config, markers);
    }
    if (['app', 'all'].includes(config.command)) {
        await runApp(config, markers);
    }
    writeReport(config, registry);
}

main().then(() => process.exit(), error => {
    console.error(error.message);
    process.exit(1);
});
