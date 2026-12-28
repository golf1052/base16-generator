/**
 * Situations to open in VS Code so that as many colors as possible are on screen.
 *
 * Each scenario can have these steps:
 *   setup       runs inside VS Code with the helpers from extension.js
 *   page        runs in the audit with a Playwright page, for things that need a mouse or keyboard
 *   afterTheme  like page, but runs again after every theme change, for things that are only painted when they happen
 *   cleanup     runs inside VS Code at the end
 *
 * Scenarios run in order and can build on the ones before them. Those share a name prefix, so that
 * --filter "^debug-" still runs everything it needs.
 *
 * Set mock on scenarios that build their own elements instead of opening real UI. The report lists them separately.
 */

const conflict = [
    {
        name: 'editor-diagnostics',
        async setup({ vscode, openAt, store, sleep }) {
            const editor = await openAt('a.ts', 6, 15, 19);
            const diagnostic = (line, start, end, severity, tags) =>
                Object.assign(new vscode.Diagnostic(new vscode.Range(line, start, line, end), 'message', severity), { tags });
            store.diagnostics ??= vscode.languages.createDiagnosticCollection('audit');
            store.diagnostics.set(editor.document.uri, [
                diagnostic(3, 21, 26, vscode.DiagnosticSeverity.Error),
                diagnostic(4, 4, 9, vscode.DiagnosticSeverity.Warning),
                diagnostic(9, 5, 9, vscode.DiagnosticSeverity.Information),
                diagnostic(10, 10, 15, vscode.DiagnosticSeverity.Hint),
                diagnostic(5, 14, 20, vscode.DiagnosticSeverity.Hint, [vscode.DiagnosticTag.Unnecessary])
            ]);
            await sleep(1500);
        }
    },
    {
        name: 'editor-multicursor',
        async setup({ vscode, open }) {
            const editor = await open('a.ts');
            editor.selections = [
                new vscode.Selection(12, 0, 12, 1), new vscode.Selection(13, 0, 13, 1), new vscode.Selection(4, 4, 4, 9)
            ];
        }
    },
    {
        name: 'editor-brackets',
        async setup({ openAt }) {
            await openAt('big.js', 1, 18);
        }
    },
    {
        name: 'editor-fold',
        async setup({ openAt, run, sleep }) {
            await openAt('big.js', 18, 2);
            await run('editor.fold');
            await sleep(900);
        }
    },
    {
        name: 'editor-sticky-scroll',
        async setup({ vscode, open, sleep }) {
            const editor = await open('big.js');
            editor.revealRange(new vscode.Range(18, 0, 18, 0), vscode.TextEditorRevealType.AtTop);
            await sleep(1200);
        },
        page: page => hover(page, '.sticky-widget .sticky-line-content')
    },
    {
        name: 'editor-providers',
        async setup({ vscode, open, store, sleep }) {
            store.providers ??= [
                vscode.languages.registerCodeLensProvider('typescript', {
                    provideCodeLenses: () => [
                        new vscode.CodeLens(new vscode.Range(2, 0, 2, 5), { title: '3 references', command: 'audit.noop' })
                    ]
                }),
                vscode.languages.registerInlayHintsProvider('typescript', {
                    provideInlayHints: () => [
                        new vscode.InlayHint(new vscode.Position(11, 7), ': Greeter', vscode.InlayHintKind.Type),
                        new vscode.InlayHint(new vscode.Position(12, 8), 'name:', vscode.InlayHintKind.Parameter)
                    ]
                })
            ];
            await open('a.ts');
            await sleep(1500);
        }
    },
    {
        name: 'editor-ghost-text',
        async setup({ vscode, openAt, run, store, sleep }) {
            store.completions ??= vscode.languages.registerInlineCompletionItemProvider('typescript', {
                provideInlineCompletionItems: (_, position) =>
                    position.line === 14 ? [new vscode.InlineCompletionItem('const ghost = g.greet("z");')] : []
            });
            await openAt('a.ts', 14, 0);
            await run('editor.action.inlineSuggest.trigger');
            await sleep(1500);
        }
    },
    {
        name: 'editor-snippet',
        async setup({ vscode, openAt, sleep }) {
            const editor = await openAt('a.ts', 14, 0);
            await editor.insertSnippet(new vscode.SnippetString('for (const ${1:x} of ${2:xs}) { ${3:body} }$0'));
            await sleep(700);
        },
        async cleanup({ run }) {
            await run('undo');
        }
    },
    {
        name: 'editor-linked-editing',
        async setup({ openAt, sleep }) {
            await openAt({ language: 'html', content: '<section>\n  <p>hi</p>\n</section>' }, 0, 3);
            await sleep(1200);
        }
    },
    {
        name: 'editor-unicode',
        async setup({ open, sleep }) {
            await open({ language: 'javascript', content: 'const \u0430bc = "\u200bhidden";\n' });
            await sleep(1000);
        }
    },
    {
        name: 'editor-composition',
        async setup({ openAt }) {
            await openAt('a.ts', 12, 9);
        },
        // Input method editors use this event to mark the text being composed.
        async afterTheme(page) {
            await page.evaluate(() => {
                const context = document.querySelector('.editor-group-container.active .native-edit-context')?.editContext;
                if (!context) {
                    return;
                }
                const rangeEnd = context.selectionStart;
                context.dispatchEvent(new TextFormatUpdateEvent('textformatupdate', {
                    textFormats: [
                        new TextFormat({ rangeStart: rangeEnd - 3, rangeEnd, underlineStyle: 'solid', underlineThickness: 'thick' })
                    ]
                }));
            });
            await page.waitForTimeout(400);
        }
    },
    {
        name: 'editor-context-menu',
        async setup({ open }) {
            await open('a.ts');
        },
        async page(page) {
            await page.locator('.editor-instance .view-lines').first().click({ button: 'right', timeout: 4000 });
            await page.waitForTimeout(900);
        }
    },
    ...[['error', 0], ['warning', 3], ['info', 5]].map(([severity, line]) => ({
        name: `editor-marker-${severity}`,
        async setup({ openAt, run, sleep }) {
            await openAt('a.ts', line, line === 3 ? 27 : 0);
            await run('editor.action.marker.next');
            await sleep(1200);
        }
    })),
    {
        name: 'find-replace',
        async setup({ openAt, run, sleep }) {
            await openAt('big.js', 1, 10, 15);
            await run('editor.action.startFindReplaceAction');
            await sleep(900);
        },
        page: page => hover(page, '.find-widget.visible .monaco-custom-toggle')
    },
    {
        name: 'find-invalid',
        async setup({ open, run, sleep }) {
            await open('big.js');
            await run('editor.actions.findWithArgs', { searchString: '(', isRegex: true });
            await sleep(900);
        }
    },
    {
        name: 'suggest',
        async setup({ openAt, run, sleep }) {
            await openAt('a.ts', 12, 2);
            await run('editor.action.triggerSuggest');
            await sleep(2500);
        }
    },
    ...[0, 12, 24].map(start => ({
        name: `suggest-kinds-${start}`,
        async setup({ vscode, openAt, run, store, sleep }) {
            const kinds = enumNames(vscode.CompletionItemKind).slice(start, start + 12);
            store.kinds?.dispose();
            store.kinds = vscode.languages.registerCompletionItemProvider({ scheme: 'untitled' }, {
                provideCompletionItems: () => kinds.map((kind, i) =>
                    new vscode.CompletionItem(`zz${String(i).padStart(2, '0')}${kind}`, vscode.CompletionItemKind[kind]))
            });
            await openAt({ language: 'plaintext', content: 'zz' }, 0, 2);
            await run('editor.action.triggerSuggest');
            await sleep(1800);
        }
    })),
    {
        name: 'hover',
        async setup({ openAt, run, sleep }) {
            await openAt('a.ts', 3, 23);
            await run('editor.action.showHover');
            await sleep(1200);
        }
    },
    {
        name: 'parameter-hints',
        async setup({ openAt, run, sleep }) {
            await openAt('a.ts', 12, 8);
            await run('editor.action.triggerParameterHints');
            await sleep(1500);
        }
    },
    {
        name: 'peek',
        async setup({ openAt, run, sleep }) {
            await openAt('a.ts', 4, 5);
            await run('editor.action.referenceSearch.trigger');
            await sleep(2500);
        }
    },
    {
        name: 'rename',
        async setup({ openAt, run, sleep }) {
            await openAt('a.ts', 4, 5);
            // This only finishes once the rename box closes.
            run('editor.action.rename');
            await sleep(2000);
        }
    },
    // The list doesn't fit every kind of symbol, so the second search finds the ones that are cut off.
    ...[['all', '@zz'], ['type', '@zzt']].map(([name, search]) => ({
        name: `quick-open-symbols-${name}`,
        async setup({ vscode, open, run, store, sleep }) {
            const range = new vscode.Range(0, 0, 0, 1);
            store.symbols ??= vscode.languages.registerDocumentSymbolProvider({ pattern: '**/README.md' }, {
                provideDocumentSymbols: () => enumNames(vscode.SymbolKind)
                    .map(kind => new vscode.DocumentSymbol(`zz${kind}`, '', vscode.SymbolKind[kind], range, range))
            });
            await open('README.md');
            run('workbench.action.quickOpen', search);
            await sleep(2000);
        },
        // The first result is selected, which changes the color of its icon.
        async page(page) {
            await page.keyboard.press('ArrowDown');
            await page.waitForTimeout(400);
        }
    })),
    {
        name: 'quick-open-commands',
        async setup({ run, sleep }) {
            run('workbench.action.quickOpen', '>edit');
            await sleep(1200);
        }
    },
    {
        name: 'quick-pick',
        async setup({ vscode, sleep }) {
            vscode.window.showQuickPick([
                { label: 'Group', kind: vscode.QuickPickItemKind.Separator },
                { label: '$(star) One', description: 'description', detail: 'detail', picked: true },
                { label: 'Two', buttons: [{ iconPath: new vscode.ThemeIcon('gear') }] }
            ], { canPickMany: true, title: 'Title' });
            await sleep(800);
        }
    },
    ...['Error', 'Warning', 'Info'].map(severity => ({
        name: `input-box-${severity.toLowerCase()}`,
        async setup({ vscode, sleep }) {
            vscode.window.showInputBox({
                value: 'x',
                title: 'Title',
                prompt: 'Prompt',
                validateInput: () => ({ message: severity, severity: vscode.InputBoxValidationSeverity[severity] })
            });
            await sleep(800);
        }
    })),
    {
        name: 'notifications-toasts',
        async setup({ vscode, sleep }) {
            showNotifications(vscode);
            await sleep(1200);
        },
        async cleanup({ run }) {
            await run('notifications.clearAll');
        }
    },
    {
        name: 'notifications-center',
        async setup({ vscode, run, sleep }) {
            showNotifications(vscode);
            const location = vscode.ProgressLocation.Notification;
            vscode.window.withProgress({ location, title: 'Progress', cancellable: true }, () => sleep(9000));
            await sleep(500);
            await run('notifications.showList');
            await sleep(800);
        },
        async cleanup({ run }) {
            await run('notifications.clearAll');
        }
    },
    {
        name: 'status-bar',
        async setup({ vscode, store, sleep }) {
            store.statusBar ??= ['error', 'warning'].map(kind => {
                const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
                item.text = `$(${kind}) ${kind}`;
                item.command = 'audit.noop';
                item.backgroundColor = new vscode.ThemeColor(`statusBarItem.${kind}Background`);
                item.show();
                return item;
            });
            await sleep(500);
        }
    },
    {
        name: 'tree-view',
        async setup({ vscode, run, store, sleep }) {
            const colors = { A: 'charts.red', B: 'charts.orange', C: 'charts.purple' };
            const isParent = item => item.length === 1;
            const { Collapsed, None } = vscode.TreeItemCollapsibleState;
            await run('workbench.view.explorer');
            store.tree ??= vscode.window.createTreeView('audit.tree', {
                treeDataProvider: {
                    getChildren: item => !item ? Object.keys(colors) : isParent(item) ? [`${item}1`, `${item}2`] : [],
                    getParent: item => isParent(item) ? undefined : item[0],
                    getTreeItem: item => Object.assign(new vscode.TreeItem(item, isParent(item) ? Collapsed : None), {
                        description: 'description',
                        iconPath: new vscode.ThemeIcon('beaker', new vscode.ThemeColor(colors[item[0]])),
                        checkboxState: vscode.TreeItemCheckboxState.Checked
                    })
                }
            });
            store.tree.badge = { value: 3, tooltip: 'Badge' };
            store.tree.message = 'Message';
            await store.tree.reveal('A', { expand: true, select: true, focus: true });
            await sleep(900);
        }
    },
    {
        name: 'tree-find',
        async setup({ run, sleep }) {
            await run('workbench.files.action.focusFilesExplorer');
            await run('list.find');
            await sleep(600);
        },
        async page(page) {
            await page.keyboard.type('zzz');
            await page.waitForTimeout(600);
        },
        async cleanup({ run }) {
            await run('list.closeFind');
        }
    },
    {
        name: 'outline',
        async setup({ open, run, sleep }) {
            await open('a.ts');
            await run('outline.focus');
            await sleep(1500);
        }
    },
    {
        name: 'breadcrumbs',
        async setup({ openAt, run, sleep }) {
            await openAt('a.ts', 5, 10);
            await run('breadcrumbs.focusAndSelect');
            await sleep(1200);
        }
    },
    {
        name: 'menu-bar',
        async page(page) {
            await page.locator('.menubar-menu-button').nth(2).click({ timeout: 4000 });
            await page.waitForTimeout(800);
        }
    },
    {
        name: 'comments',
        async setup({ vscode, open, run, store, sleep }) {
            const { document } = await open('a.ts');
            const { Resolved, Unresolved } = vscode.CommentThreadState;
            store.comments = vscode.comments.createCommentController('audit', 'Audit');
            store.comments.commentingRangeProvider = { provideCommentingRanges: () => [new vscode.Range(0, 0, 13, 0)] };
            for (const [line, state] of [[3, Unresolved], [9, Resolved]]) {
                const thread = store.comments.createCommentThread(document.uri, new vscode.Range(line, 0, line + 1, 3), [
                    { body: 'Comment body', mode: vscode.CommentMode.Preview, author: { name: 'Author' } }
                ]);
                thread.state = state;
                thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
            }
            await sleep(1500);
            await run('workbench.action.focusCommentsPanel');
            await sleep(1200);
        },
        cleanup({ store }) {
            store.comments.dispose();
        }
    },
    {
        name: 'testing-running',
        async setup({ vscode, open, run, store, sleep }) {
            const { document } = await open('a.ts');
            const range = (line, start, end) => new vscode.Range(line, start, line, end);
            const controller = vscode.tests.createTestController('audit', 'Audit Tests');
            const tests = {};
            ['passed', 'failed', 'errored', 'skipped', 'queued', 'running', 'unset'].forEach((name, i) => {
                tests[name] = controller.createTestItem(name, name, document.uri);
                tests[name].range = range(i + 2, 0, 5);
                controller.items.add(tests[name]);
            });
            controller.createRunProfile('Run', vscode.TestRunProfileKind.Run, () => { }, true);
            const coverage = controller.createRunProfile('Coverage', vscode.TestRunProfileKind.Coverage, () => { });
            coverage.loadDetailedCoverage = async () => [
                new vscode.StatementCoverage(3, range(3, 4, 30)),
                new vscode.StatementCoverage(0, range(5, 8, 24)),
                new vscode.StatementCoverage(2, range(6, 8, 20), [
                    new vscode.BranchCoverage(0, range(6, 15, 19), 'else'),
                    new vscode.BranchCoverage(2, range(6, 20, 25), 'if')
                ])
            ];

            const message = vscode.TestMessage.diff('expected 1 to be 2', '1', '2');
            message.location = new vscode.Location(document.uri, new vscode.Position(3, 4));
            const testRun = store.testRun = controller.createTestRun(new vscode.TestRunRequest(undefined, undefined, coverage));
            testRun.passed(tests.passed, 10);
            testRun.failed(tests.failed, message);
            testRun.errored(tests.errored, new vscode.TestMessage('error'));
            testRun.skipped(tests.skipped);
            testRun.enqueued(tests.queued);
            testRun.started(tests.running);
            testRun.appendOutput('log line\r\n', new vscode.Location(document.uri, new vscode.Position(12, 0)));
            testRun.addCoverage(new vscode.FileCoverage(
                document.uri, new vscode.TestCoverageCount(2, 3), new vscode.TestCoverageCount(1, 2)));
            await run('workbench.view.testing.focus');
            await sleep(2000);
        }
    },
    {
        name: 'testing-coverage',
        async setup({ open, store, sleep }) {
            store.testRun.end();
            await sleep(1500);
            await open('a.ts');
            await sleep(1000);
        }
    },
    {
        name: 'panel-problems',
        async setup({ open, run, sleep }) {
            await open('a.ts');
            await run('workbench.panel.markers.view.focus');
            await sleep(800);
        }
    },
    {
        name: 'panel-output',
        async setup({ vscode, store, sleep }) {
            store.output ??= vscode.window.createOutputChannel('Audit', { log: true });
            ['info', 'warn', 'error'].forEach(level => store.output[level](level));
            store.output.show();
            await sleep(1200);
        }
    },
    {
        name: 'editor-groups',
        async setup({ vscode, open, run, sleep }) {
            const { One, Two } = vscode.ViewColumn;
            for (const file of ['a.ts', 'big.js', 'README.md']) {
                await open(file, { viewColumn: One });
            }
            await run('workbench.action.pinEditor');
            await open('README.md', { viewColumn: Two });
            await run('workbench.action.newGroupBelow');
            const editor = await open('a.ts', { viewColumn: One });
            await editor.edit(edit => edit.insert(new vscode.Position(14, 0), '// unsaved'));
            await sleep(900);
        },
        async cleanup({ closeEditors }) {
            await closeEditors();
        }
    },
    {
        name: 'diff',
        async setup({ vscode, run, sleep }) {
            const lines = Array.from({ length: 60 }, (_, i) => `let line${i} = ${i};`);
            const moved = ['function moved() {', '  const a = 1;', '  const b = 2;', '  const c = a + b;', '  return c * 42;', '}'];
            const document = content => vscode.workspace.openTextDocument({ language: 'javascript', content: content.join('\n') });
            const before = await document([...lines.slice(0, 5), ...moved, ...lines.slice(5)]);
            const after = await document([
                ...lines.slice(0, 40).map(line => line.replace('= 3;', '= 333;')), ...moved, ...lines.slice(40, 58), 'added();'
            ]);
            await run('vscode.diff', before.uri, after.uri, 'Diff');
            await sleep(2500);
        }
    },
    {
        name: 'diff-active-move',
        async setup({ vscode, sleep }) {
            vscode.window.activeTextEditor.selection = new vscode.Selection(42, 2, 42, 2);
            await sleep(1200);
        }
    },
    {
        name: 'diff-multiple-files',
        async setup({ run, uri, sleep }) {
            await run('vscode.changes', 'Changes', [
                [uri('a.ts'), uri('big.js'), uri('a.ts')],
                [uri('debug.js'), uri('debug.js'), uri('README.md')]
            ]);
            await sleep(2500);
        },
        async cleanup({ closeEditors }) {
            await closeEditors();
        }
    },
    {
        name: 'merge-inline',
        async setup({ open, run, sleep }) {
            await run('workbench.view.scm');
            await open('conflict.txt');
            await sleep(1500);
        }
    },
    {
        name: 'merge-editor',
        async setup({ run, uri, sleep }) {
            await run('git.openMergeEditor', uri('conflict.txt'));
            await sleep(3500);
        }
    },
    {
        name: 'merge-editor-base',
        async setup({ run, sleep }) {
            await run('merge.showBase');
            await sleep(1500);
        },
        // The base is only compared with a side once that side has focus.
        async page(page) {
            await page.locator('.merge-editor .code-view').filter({ has: page.locator('.title', { hasText: /^Current/ }) })
                .locator('.view-line').nth(1).click({ position: { x: 20, y: 6 }, timeout: 4000 });
            await page.waitForTimeout(800);
        },
        async cleanup({ run }) {
            await run('merge.showBase');
        }
    },
    {
        name: 'merge-editor-handled',
        async setup({ run, sleep }) {
            await run('merge.acceptAllInput1');
            await sleep(1500);
        }
    },
    {
        name: 'merge-editor-handled-focused',
        async page(page) {
            await page.locator('.merge-editor .code-view').filter({ has: page.locator('.title', { hasText: /^Result/ }) })
                .locator('.view-line').nth(1).click({ position: { x: 5, y: 6 }, timeout: 4000 });
            await page.waitForTimeout(800);
        },
        async cleanup({ closeEditors }) {
            await closeEditors();
        }
    },
    {
        name: 'terminal-output',
        async setup({ vscode, store, sleep }) {
            store.terminal = vscode.window.createTerminal({ name: 'Audit' });
            store.terminal.show();
            // Command decorations and sticky scroll need shell integration.
            for (let i = 0; i < 30 && !store.terminal.shellIntegration; i++) {
                await sleep(500);
            }
            await sleep(1000);
            store.terminal.sendText('node missing.js');
            await sleep(1500);
            store.terminal.sendText('node terminal.js');
            await sleep(2000);
        }
    },
    {
        name: 'terminal-top',
        async setup({ run, sleep }) {
            await run('workbench.action.terminal.scrollToTop');
            await sleep(800);
        }
    },
    {
        name: 'terminal-sticky-scroll',
        async setup({ run, sleep }) {
            await run('workbench.action.terminal.scrollToBottom');
            await run('workbench.action.terminal.scrollUp');
            await sleep(900);
        },
        page: page => hover(page, '.terminal-sticky-scroll')
    },
    {
        name: 'terminal-find',
        async setup({ run, sleep }) {
            await run('workbench.action.terminal.focusFind');
            await sleep(600);
        },
        async page(page) {
            await page.keyboard.type('value', { delay: 40 });
            await page.waitForTimeout(1500);
        },
        // Matches keep the colors from when they were found.
        async afterTheme(page) {
            await page.keyboard.press('Enter');
            await page.waitForTimeout(900);
        },
        async cleanup({ run }) {
            await run('workbench.action.terminal.hideFind');
        }
    },
    {
        name: 'terminal-selection',
        async setup({ run, sleep }) {
            await run('workbench.action.terminal.selectAll');
            await sleep(600);
        },
        async cleanup({ run }) {
            await run('workbench.action.terminal.clearSelection');
        }
    },
    {
        name: 'terminal-suggest',
        async setup({ run, store, sleep }) {
            await run('workbench.action.terminal.focus');
            store.terminal.sendText('git che', false);
            await sleep(600);
            await run('workbench.action.terminal.triggerSuggest');
            await sleep(2500);
        }
    },
    {
        name: 'terminal-split',
        async setup({ run, sleep }) {
            await run('workbench.action.terminal.split');
            await sleep(3000);
        },
        async cleanup({ run }) {
            await run('workbench.action.terminal.killAll');
        }
    },
    {
        name: 'debug-breakpoint',
        async setup({ vscode, open, path, sleep }) {
            const { document } = await open('debug.js');
            const breakpoint = (line, enabled, log) => new vscode.SourceBreakpoint(
                new vscode.Location(document.uri, new vscode.Position(line, 0)), enabled, undefined, undefined, log);
            vscode.debug.addBreakpoints([breakpoint(8, true), breakpoint(1, false), breakpoint(12, true, 'log')]);
            await vscode.debug.startDebugging(vscode.workspace.workspaceFolders[0], {
                type: 'node', request: 'launch', name: 'Audit', program: path('debug.js'), console: 'internalConsole'
            });
            for (let i = 0; i < 40 && !vscode.debug.activeStackItem; i++) {
                await sleep(500);
            }
            await sleep(1500);
        }
    },
    {
        name: 'debug-inner-frame',
        async setup({ run, sleep }) {
            await run('workbench.action.debug.continue');
            await sleep(3000);
        }
    },
    {
        name: 'debug-outer-frame',
        async setup({ run, sleep }) {
            await run('workbench.action.debug.callStackDown');
            await sleep(1500);
        }
    },
    {
        name: 'debug-exception',
        async setup({ vscode, run, sleep }) {
            await vscode.debug.activeDebugSession.customRequest('setExceptionBreakpoints', { filters: ['all'] });
            await run('workbench.debug.action.focusRepl');
            await run('workbench.action.debug.continue');
            await sleep(3500);
        },
        async cleanup({ vscode, closeEditors, sleep }) {
            await vscode.debug.stopDebugging();
            vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
            await sleep(1000);
            await closeEditors();
        }
    },
    {
        name: 'notebook-cells',
        async setup({ vscode, run, store, sleep }) {
            await run('workbench.action.closePanel');
            store.serializer = vscode.workspace.registerNotebookSerializer('audit-notebook', {
                deserializeNotebook: () => new vscode.NotebookData([]),
                serializeNotebook: () => new Uint8Array()
            });
            const controller = vscode.notebooks.createNotebookController('audit-kernel', 'audit-notebook', 'Audit Kernel');
            controller.supportsExecutionOrder = true;
            // One cell succeeds, one fails, and one keeps running.
            controller.executeHandler = async cells => {
                for (const cell of cells) {
                    const text = cell.document.getText();
                    const execution = controller.createNotebookCellExecution(cell);
                    execution.executionOrder = cell.index;
                    execution.start(Date.now());
                    const output = text === 'fail()'
                        ? vscode.NotebookCellOutputItem.error(new Error('failed'))
                        : vscode.NotebookCellOutputItem.text('output text');
                    await execution.replaceOutput([new vscode.NotebookCellOutput([output])]);
                    if (text !== 'run()') {
                        execution.end(text !== 'fail()', Date.now());
                    }
                }
            };
            const code = text => new vscode.NotebookCellData(vscode.NotebookCellKind.Code, text, 'javascript');
            const heading = new vscode.NotebookCellData(vscode.NotebookCellKind.Markup, '# Heading', 'markdown');
            const notebook = await vscode.workspace.openNotebookDocument('audit-notebook',
                new vscode.NotebookData([heading, code('succeed()'), code('fail()'), code('run()')]));
            await vscode.window.showNotebookDocument(notebook);
            await sleep(1200);
            await run('notebook.selectKernel', { id: 'audit-kernel', extension: 'base16.theme-audit' });
            await run('notebook.execute');
            await sleep(3000);
        }
    },
    {
        name: 'notebook-selection',
        async setup({ vscode, sleep }) {
            vscode.window.activeNotebookEditor.selections = [new vscode.NotebookRange(1, 3)];
            await sleep(900);
        },
        async cleanup({ closeEditors }) {
            await closeEditors();
        }
    },
    {
        name: 'search-view',
        async setup({ run, sleep }) {
            await run('workbench.action.findInFiles', {
                query: 'value', replace: 'other', triggerSearch: true, showIncludesExcludes: true
            });
            await sleep(2500);
        }
    },
    ...[
        ['search-editor', 'search.action.openNewEditor', { query: 'value', triggerSearch: true, showIncludesExcludes: true }],
        ['settings', 'workbench.action.openSettings', 'editor font'],
        ['settings-controls', 'workbench.action.openSettings', '@id:files.autoSave,editor.tabSize,editor.minimap.enabled,files.exclude'],
        ['keyboard-shortcuts', 'workbench.action.openGlobalKeybindings'],
        ['extensions-view', 'workbench.extensions.search', '@builtin git'],
        ['extension-details', 'extension.open', 'vscode.git'],
        ['profiles', 'workbench.profiles.actions.manageProfiles'],
        ['welcome', 'workbench.action.openWalkthrough'],
        ['walkthrough', 'workbench.action.openWalkthrough', 'base16.theme-audit#walkthrough', false]
    ].map(([name, command, ...args]) => ({
        name,
        async setup({ run, sleep }) {
            await run(command, ...args);
            await sleep(3000);
        },
        // Some of these open on top of the window and would cover the next scenario.
        async cleanup({ closeEditors }) {
            await closeEditors();
        }
    })),
    {
        name: 'chat-view',
        async setup({ run, sleep }) {
            await run('workbench.action.chat.open');
            await sleep(2000);
        }
    },
    {
        name: 'layout-activity-bar-top',
        async setup({ configure, open, run, sleep }) {
            await configure('workbench.activityBar.location', 'top');
            await open('a.ts');
            await run('workbench.view.explorer');
            await sleep(1500);
        },
        async cleanup({ configure }) {
            await configure('workbench.activityBar.location', 'default');
        }
    },
    {
        name: 'layout-classic',
        async setup({ configure, open, run, sleep }) {
            await configure('workbench.experimental.modernUI', false);
            await open('a.ts');
            await run('workbench.view.scm');
            await run('workbench.panel.markers.view.focus');
            await sleep(2000);
        }
    },
    {
        name: 'layout-classic-settings',
        async setup({ run, sleep }) {
            await run('workbench.action.openSettings', 'editor font');
            await sleep(3000);
        },
        async cleanup({ closeEditors }) {
            await closeEditors();
        }
    },
    {
        name: 'layout-classic-activity-bar-top',
        async setup({ configure, sleep }) {
            await configure('workbench.activityBar.location', 'top');
            await sleep(1500);
        },
        async cleanup({ configure }) {
            await configure('workbench.activityBar.location', 'default');
            await configure('workbench.experimental.modernUI', true);
        }
    },
    // This leaves its elements behind, so keep it last.
    {
        name: 'mock-elements',
        mock: true,
        setup: ({ closeEditors }) => closeEditors(),
        page: showMockElements
    }
];

const history = [
    {
        name: 'source-control-graph',
        async setup({ run, sleep }) {
            await run('workbench.view.scm');
            await sleep(3500);
        }
    },
    {
        name: 'source-control-graph-hover',
        async page(page) {
            await page.locator('.scm-history-view .monaco-list-row').nth(3).hover({ timeout: 4000 });
            await page.waitForTimeout(2500);
        }
    },
    {
        name: 'source-control-staged',
        async setup({ open, sleep }) {
            await open('big.js');
            await sleep(2500);
        }
    },
    {
        name: 'source-control-diff3',
        async setup({ open, sleep }) {
            await open('diff3.txt');
            await sleep(1500);
        }
    }
];

const profile = [
    {
        name: 'profile-badge',
        async setup({ run, sleep }) {
            await run('workbench.view.explorer');
            await sleep(1500);
        }
    }
];

function enumNames(enumeration) {
    return Object.keys(enumeration).filter(key => isNaN(key));
}

function showNotifications({ window }) {
    window.showErrorMessage('Error message', 'Fix');
    window.showWarningMessage('Warning [link](https://example.com)');
    window.showInformationMessage('Info', 'OK', 'Later');
}

async function hover(page, selector) {
    await page.locator(selector).first().hover({ timeout: 4000, force: true });
    await page.waitForTimeout(900);
}

/**
 * Builds elements that match VS Code's own CSS selectors, for UI that needs the Marketplace, a remote window, or an
 * extension with usage history.
 */
async function showMockElements(page) {
    await page.evaluate(() => {
        const element = (tag, className, ...children) => {
            const result = document.createElement(tag);
            result.className = className;
            result.append(...children);
            return result;
        };
        const svg = (tag, attributes, color) => {
            const result = document.createElementNS('http://www.w3.org/2000/svg', tag);
            Object.entries(attributes).forEach(([name, value]) => result.setAttribute(name, value));
            if (color) {
                result.style.stroke = `var(--vscode-${color})`;
            }
            return result;
        };
        const icon = name => element('span', `codicon codicon-${name}`);

        const chart = svg('svg', { width: 300, height: 80 });
        chart.append(
            svg('line', { x1: 0, y1: 75, x2: 300, y2: 75, 'stroke-width': 2 }, 'chart-axis'),
            svg('line', { x1: 0, y1: 40, x2: 300, y2: 40, 'stroke-width': 2 }, 'chart-guide'),
            svg('path', { d: 'M0 70 L80 30 L160 50 L300 10', fill: 'none', 'stroke-width': 2 }, 'chart-line'));

        const container = element('div', '',
            element('div', 'interactive-item-container', element('div', 'header',
                element('div', 'avatar codicon-avatar', icon('account')))),
            element('div', 'extension-ratings', icon('star-full codicon-mcp-server-starred'), ' starred'),
            element('div', 'extension-private-badge', icon('lock'), ' private'),
            element('div', 'extension-editor', element('div', 'header', element('div', 'details', element('div', 'subtitle',
                element('span', 'sponsor', icon('extensions-sponsor codicon-heart-filled'), ' sponsor'))))),
            chart);
        container.style.cssText = 'position: absolute; left: 420px; top: 120px; width: 600px; padding: 20px; z-index: 9999;' +
            'background: var(--vscode-editor-background)';
        document.querySelector('.monaco-workbench').append(container);
        document.querySelector('.part.statusbar .statusbar-item').classList.add('offline-kind');
    });
    await page.waitForTimeout(400);
}

module.exports = { groups: { conflict, history, profile } };
