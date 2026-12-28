const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const BLOCKS = Array.from({ length: 40 }, (_, i) => `function block${i + 1}(a, b) {
    const value = [a, b, { nested: (a + b) * ${i + 1} }];
    if (a > b) {
        return value;
    }
    return null;
}
`).join('\n');

const FILES = {
    'big.js': BLOCKS,
    'a.ts': `import * as fs from 'fs';

export class Greeter<T> {
    private readonly count: number = 42;
    greet(name: string): string {
        const unused = 1;
        return name + this.count; // https://example.com
    }
}
enum Kind { A, B }
interface Shape { size: number }
const g = new Greeter<number>();
g.greet('x');
g.greet('y');
`,
    'debug.js': `function inner(n) {
    const label = 'str' + n;
    const flag = n > 1;
    debugger;
    return { label, flag, n, nil: null };
}
function outer() {
    let total = 1;
    total = inner(total + 1).n;
    return total;
}
console.log('info message');
console.warn('warn message');
console.error('error message');
outer();
try { throw new Error('caught'); } catch {}
`,
    'README.md': `# Title

> quote

\`code\` [link](https://example.com)

> [!NOTE]
> note
`,
    'terminal.js': `for (const code of [30, 90]) {
    console.log(Array.from({ length: 8 }, (_, i) => \`\\x1b[\${code + i}m color\${i} \\x1b[0m\`).join(''));
}
for (let i = 1; i <= 90; i++) {
    console.log(\`row \${i} value\`);
}
`,
    'conflict.txt': 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\n'
};

/** Creates a git repository that ignores the user's git config, so that hooks and signing can't interfere. */
function createRepository(directory, emptyConfig) {
    fs.mkdirSync(directory, { recursive: true });
    const env = {
        ...process.env,
        GIT_CONFIG_GLOBAL: emptyConfig,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_NAME: 'Ada', GIT_AUTHOR_EMAIL: 'ada@example.com',
        GIT_COMMITTER_NAME: 'Ada', GIT_COMMITTER_EMAIL: 'ada@example.com'
    };
    const git = (...args) => execFileSync('git', args, { cwd: directory, env, stdio: 'pipe' });
    const write = (file, content) => fs.writeFileSync(path.join(directory, file), content);
    const commit = message => {
        git('add', '.');
        git('commit', '-m', message);
    };
    git('init', '-b', 'main');
    git('config', 'core.autocrlf', 'false');
    git('config', 'user.name', 'Ada');
    git('config', 'user.email', 'ada@example.com');
    Object.entries(FILES).forEach(([file, content]) => write(file, content));
    commit('first commit');
    return { git, write, commit };
}

/** A repository in the middle of a merge with conflicts. */
function createConflict(directory, emptyConfig) {
    const { git, write, commit } = createRepository(directory, emptyConfig);
    git('checkout', '-b', 'feature');
    write('conflict.txt', 'one\ntwo feature\nthree\nfour\nfive feature\nsix\nseven\neight\nnine feature\n');
    commit('feature change');
    git('checkout', 'main');
    write('conflict.txt', 'one\ntwo main\nthree\nfour\nfive main\nsix\nseven main only\neight\n');
    commit('main change');
    try {
        git('merge', 'feature');
    } catch {
        // The conflict is the point.
    }
}

/** A repository with several merged branches, a remote, and both staged and unstaged changes. */
function createHistory(directory, emptyConfig) {
    const { git, write, commit } = createRepository(directory, emptyConfig);
    const branches = [1, 2, 3, 4, 5, 6].map(n => `branch${n}`);
    branches.forEach(branch => git('branch', branch));
    for (const branch of branches) {
        git('checkout', branch);
        write(`${branch}.txt`, 'a\n');
        commit(`${branch} first`);
        write(`${branch}.txt`, 'a b\n');
        commit(`${branch} second`);
    }
    git('checkout', 'main');
    write('main.txt', 'main\n');
    commit('main work');
    branches.forEach(branch => git('merge', '--no-ff', branch, '-m', `merge ${branch}`));

    const remote = `${directory}.git`;
    git('init', '--bare', '-b', 'main', remote);
    git('remote', 'add', 'origin', remote);
    git('push', '-u', 'origin', 'main');
    git('checkout', '-b', 'topic');
    git('push', '-u', 'origin', 'topic');
    write('topic.txt', 'topic\n');
    commit('topic work');

    const staged = BLOCKS
        .replace('nested: (a + b) * 2 ', "nested: 'staged' ")
        .replace('function block3(a, b) {\n', 'function block3(a, b) {\n    const added = 1;\n')
        .replace('    const value = [a, b, { nested: (a + b) * 4 }];\n', '');
    write('big.js', staged);
    git('add', 'big.js');
    write('big.js', staged.replace('nested: (a + b) * 5 ', "nested: 'unstaged' "));
    write('diff3.txt', 'top\n<<<<<<< HEAD\nours\n||||||| base\nbase text\n=======\ntheirs\n>>>>>>> topic\nbottom\n');
}

module.exports = { createConflict, createHistory };
