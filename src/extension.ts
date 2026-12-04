import * as vscode from 'vscode';
import { formatCasl2Text } from './casl2/formatter';
import { getCasl2Hover } from './casl2/hover';
import { isTabIndentedCasl2Document } from './casl2/indentation';
import {
  CASL2_SNIPPETS,
  renderCasl2SnippetBody,
  renderCasl2SnippetPreview,
} from './casl2/snippets';
import { computeShiftTabAlign, computeTabAlign } from './casl2/tabAlignment';
import { AlignmentConfig } from './casl2/types';
import { validateCasl2Document } from './casl2/validator';
import { assembleCasl2, formatAssembleListing } from './comet2/assembler';
import { Comet2Pseudoterminal, Comet2TerminalMode } from './comet2Terminal';
import {
  loadAlignmentConfig,
  loadComet2Config,
  loadLabelScope,
  resolveCasl2DefaultTabSize,
} from './config';
import {
  Casl2DebugAdapterDescriptorFactory,
  Casl2DebugConfigurationProvider,
} from './debugAdapter';
import { MESSAGES } from './messages';

const CASL2_SELECTOR: vscode.DocumentSelector = { language: 'casl2' };

function getBaseName(pathOrUri: string): string {
  const withoutQuery = pathOrUri.split(/[?#]/)[0] ?? '';
  const parts = withoutQuery.split(/[\\/]/).filter((p) => p.length > 0);
  return parts[parts.length - 1] ?? 'untitled.cas';
}

function computeLineEdits(
  document: vscode.TextDocument,
  config: AlignmentConfig,
  startLine: number,
  endLine: number,
  outputChannel: vscode.OutputChannel
): vscode.TextEdit[] {
  const result = formatCasl2Text(document.getText(), config, startLine, endLine);

  if (result.diagnostics.length > 0) {
    const prefix = MESSAGES.diagnosticLogPrefix(document.fileName);
    for (const diag of result.diagnostics) {
      outputChannel.appendLine(`${prefix} ${diag.message}`);
    }
  }

  const edits: vscode.TextEdit[] = [];
  for (const lineNumber of result.changedLineNumbers) {
    const line = document.lineAt(lineNumber);
    edits.push(vscode.TextEdit.replace(line.range, result.formattedLines[lineNumber]));
  }
  return edits;
}

function resolveRangeLines(range: vscode.Range): { startLine: number; endLine: number } {
  const startLine = range.start.line;
  let endLine = range.end.line;
  if (range.end.character === 0 && endLine > startLine) {
    endLine -= 1;
  }
  return { startLine, endLine };
}

async function applyTextEditsToEditor(
  editor: vscode.TextEditor,
  edits: readonly vscode.TextEdit[]
): Promise<boolean> {
  if (edits.length === 0) {
    return true;
  }
  return editor.edit((editBuilder) => {
    for (const edit of edits) {
      editBuilder.replace(edit.range, edit.newText);
    }
  });
}

async function handleTabCommand(
  direction: 'forward' | 'backward',
  outputChannel: vscode.OutputChannel
): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== 'casl2') {
    return;
  }

  const hasMultiLineSelection = editor.selections.some((sel) => !sel.isSingleLine);
  if (hasMultiLineSelection) {
    const fallbackCommand =
      direction === 'forward' ? 'editor.action.indentLines' : 'editor.action.outdentLines';
    await vscode.commands.executeCommand(fallbackCommand);
    return;
  }

  const config = loadAlignmentConfig(editor.document, outputChannel, editor.options);
  const nextSelections: vscode.Selection[] = new Array(editor.selections.length);
  const lineUpdates = new Map<number, { range: vscode.Range; newText: string }>();

  for (let i = 0; i < editor.selections.length; i += 1) {
    const sel = editor.selections[i];
    const lineNumber = sel.active.line;
    const line = editor.document.lineAt(lineNumber);
    const compute = direction === 'forward' ? computeTabAlign : computeShiftTabAlign;
    const alignResult = compute(line.text, sel.active.character, config);

    if (alignResult.newLineText !== line.text && !lineUpdates.has(lineNumber)) {
      lineUpdates.set(lineNumber, {
        range: line.range,
        newText: alignResult.newLineText,
      });
    }

    const nextPos = new vscode.Position(lineNumber, alignResult.newCursorCharacter);
    nextSelections[i] = new vscode.Selection(nextPos, nextPos);
  }

  if (lineUpdates.size > 0) {
    await editor.edit((editBuilder) => {
      for (const update of lineUpdates.values()) {
        editBuilder.replace(update.range, update.newText);
      }
    });
  }

  editor.selections = nextSelections;
}

function updateDiagnostics(
  document: vscode.TextDocument,
  collection: vscode.DiagnosticCollection
): void {
  if (document.languageId !== 'casl2') {
    return;
  }
  const enabled = vscode.workspace
    .getConfiguration('casl2', document.uri)
    .get<boolean>('diagnostics.enabled', true);

  if (!enabled) {
    collection.delete(document.uri);
    return;
  }

  const items = validateCasl2Document(document.getText(), {
    labelScope: loadLabelScope(document.uri),
  });
  const diagnostics: vscode.Diagnostic[] = items.map((item) => {
    const lineObj = document.lineAt(Math.min(item.line, Math.max(0, document.lineCount - 1)));
    const start = Math.max(0, Math.min(item.startChar ?? 0, lineObj.text.length));
    const end = Math.max(start, Math.min(item.endChar ?? lineObj.text.length, lineObj.text.length));
    const range = new vscode.Range(item.line, start, item.line, end);
    const severity =
      item.severity === 'error'
        ? vscode.DiagnosticSeverity.Error
        : vscode.DiagnosticSeverity.Warning;
    const diag = new vscode.Diagnostic(range, item.message, severity);
    diag.source = MESSAGES.diagnosticSource;
    if (item.code) {
      diag.code = item.code;
    }
    return diag;
  });

  collection.set(document.uri, diagnostics);
}

/**
 * VS Code 拡張機能の有効化エントリポイント
 */
export function activate(context: vscode.ExtensionContext): void {
  const outputChannel = vscode.window.createOutputChannel(MESSAGES.outputChannelName);
  const diagnosticCollection = vscode.languages.createDiagnosticCollection('casl2');
  context.subscriptions.push(outputChannel, diagnosticCollection);

  const initializedIndentDocUris = new Set<string>();

  const applyInitialTabIndentIfNeeded = (editor: vscode.TextEditor | undefined): void => {
    if (!editor || editor.document.languageId !== 'casl2') {
      return;
    }
    const key = editor.document.uri.toString();
    if (initializedIndentDocUris.has(key)) {
      return;
    }
    initializedIndentDocUris.add(key);

    if (isTabIndentedCasl2Document(editor.document.getText())) {
      editor.options = {
        insertSpaces: false,
        tabSize: resolveCasl2DefaultTabSize(editor.document),
      };
    }
  };

  for (const doc of vscode.workspace.textDocuments) {
    updateDiagnostics(doc, diagnosticCollection);
  }
  for (const editor of vscode.window.visibleTextEditors) {
    applyInitialTabIndentIfNeeded(editor);
  }

  const openListener = vscode.workspace.onDidOpenTextDocument((doc) => {
    updateDiagnostics(doc, diagnosticCollection);
    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document.uri.toString() === doc.uri.toString()) {
        applyInitialTabIndentIfNeeded(editor);
      }
    }
  });
  const visibleEditorsListener = vscode.window.onDidChangeVisibleTextEditors((editors) => {
    for (const editor of editors) {
      applyInitialTabIndentIfNeeded(editor);
    }
  });
  const activeEditorListener = vscode.window.onDidChangeActiveTextEditor((editor) => {
    applyInitialTabIndentIfNeeded(editor);
  });
  const changeListener = vscode.workspace.onDidChangeTextDocument((event) => {
    updateDiagnostics(event.document, diagnosticCollection);
  });
  const closeListener = vscode.workspace.onDidCloseTextDocument((doc) => {
    diagnosticCollection.delete(doc.uri);
    initializedIndentDocUris.delete(doc.uri.toString());
  });
  const configListener = vscode.workspace.onDidChangeConfiguration((event) => {
    if (
      event.affectsConfiguration('casl2.diagnostics') ||
      event.affectsConfiguration('casl2.assembler')
    ) {
      for (const doc of vscode.workspace.textDocuments) {
        updateDiagnostics(doc, diagnosticCollection);
      }
    }
  });

  const snippetCompletionProvider = vscode.languages.registerCompletionItemProvider(
    CASL2_SELECTOR,
    {
      provideCompletionItems(document: vscode.TextDocument): vscode.CompletionItem[] {
        const activeEditor = vscode.window.activeTextEditor;
        const matchingEditor =
          activeEditor && activeEditor.document.uri.toString() === document.uri.toString()
            ? activeEditor
            : vscode.window.visibleTextEditors.find(
                (ed) => ed.document.uri.toString() === document.uri.toString()
              );
        const config = loadAlignmentConfig(
          document,
          outputChannel,
          matchingEditor?.options
        );

        return CASL2_SNIPPETS.map((spec) => {
          const item = new vscode.CompletionItem(spec.prefix, vscode.CompletionItemKind.Snippet);
          item.detail = spec.name;
          item.insertText = new vscode.SnippetString(renderCasl2SnippetBody(spec, config));

          const docs = new vscode.MarkdownString();
          docs.appendMarkdown(`${spec.description}\n\n`);
          docs.appendCodeblock(renderCasl2SnippetPreview(spec, config), 'casl2');
          item.documentation = docs;
          return item;
        });
      },
    }
  );

  const hoverProvider = vscode.languages.registerHoverProvider(CASL2_SELECTOR, {
    provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
      const enabled = vscode.workspace
        .getConfiguration('casl2', document.uri)
        .get<boolean>('hover.enabled', true);
      if (!enabled) {
        return undefined;
      }
      const info = getCasl2Hover(document.getText(), position.line, position.character);
      if (!info) {
        return undefined;
      }
      const range = new vscode.Range(
        position.line,
        info.startChar,
        position.line,
        info.endChar
      );
      return new vscode.Hover(new vscode.MarkdownString(info.markdown), range);
    },
  });

  const docFormatter = vscode.languages.registerDocumentFormattingEditProvider(CASL2_SELECTOR, {
    provideDocumentFormattingEdits(
      document: vscode.TextDocument,
      options: vscode.FormattingOptions
    ): vscode.TextEdit[] {
      const config = loadAlignmentConfig(document, outputChannel, options);
      const lastLine = Math.max(0, document.lineCount - 1);
      return computeLineEdits(document, config, 0, lastLine, outputChannel);
    },
  });

  const rangeFormatter = vscode.languages.registerDocumentRangeFormattingEditProvider(
    CASL2_SELECTOR,
    {
      provideDocumentRangeFormattingEdits(
        document: vscode.TextDocument,
        range: vscode.Range,
        options: vscode.FormattingOptions
      ): vscode.TextEdit[] {
        const config = loadAlignmentConfig(document, outputChannel, options);
        const { startLine, endLine } = resolveRangeLines(range);
        return computeLineEdits(document, config, startLine, endLine, outputChannel);
      },
    }
  );

  const formatDocCmd = vscode.commands.registerCommand('casl2.formatDocument', async () => {
    try {
      const editor = vscode.window.activeTextEditor;
      if (!editor || editor.document.languageId !== 'casl2') {
        void vscode.window.showInformationMessage(MESSAGES.noActiveCasl2Editor);
        return;
      }
      const config = loadAlignmentConfig(editor.document, outputChannel, editor.options);
      const lastLine = Math.max(0, editor.document.lineCount - 1);
      const edits = computeLineEdits(editor.document, config, 0, lastLine, outputChannel);
      await applyTextEditsToEditor(editor, edits);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      outputChannel.appendLine(MESSAGES.formatError(detail));
    }
  });

  const formatSelectionCmd = vscode.commands.registerCommand('casl2.formatSelection', async () => {
    try {
      const editor = vscode.window.activeTextEditor;
      if (!editor || editor.document.languageId !== 'casl2') {
        void vscode.window.showInformationMessage(MESSAGES.noActiveCasl2Editor);
        return;
      }
      const config = loadAlignmentConfig(editor.document, outputChannel, editor.options);
      const mergedEdits = new Map<number, vscode.TextEdit>();

      for (const selection of editor.selections) {
        const { startLine, endLine } = resolveRangeLines(selection);
        const edits = computeLineEdits(editor.document, config, startLine, endLine, outputChannel);
        for (const edit of edits) {
          mergedEdits.set(edit.range.start.line, edit);
        }
      }

      await applyTextEditsToEditor(editor, Array.from(mergedEdits.values()));
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      outputChannel.appendLine(MESSAGES.formatError(detail));
    }
  });

  const tabAlignCmd = vscode.commands.registerCommand('casl2.tabAlign', async () => {
    try {
      await handleTabCommand('forward', outputChannel);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      outputChannel.appendLine(MESSAGES.tabAlignError(detail));
    }
  });

  const shiftTabAlignCmd = vscode.commands.registerCommand('casl2.shiftTabAlign', async () => {
    try {
      await handleTabCommand('backward', outputChannel);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      outputChannel.appendLine(MESSAGES.tabAlignError(detail));
    }
  });

  const launchComet2Terminal = (mode: Comet2TerminalMode): void => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'casl2') {
      void vscode.window.showInformationMessage(MESSAGES.noActiveCasl2Editor);
      return;
    }

    const cometCfg = loadComet2Config(editor.document.uri, outputChannel);
    const program = assembleCasl2(editor.document.getText(), {
      labelScope: cometCfg.labelScope,
    });
    const fileName = editor.document.isUntitled
      ? 'untitled.cas'
      : getBaseName(editor.document.fileName || editor.document.uri.toString());

    if (program.errors.length > 0) {
      outputChannel.clear();
      outputChannel.appendLine(`=== ${fileName} アセンブルエラー ===`);
      for (const err of program.errors) {
        outputChannel.appendLine(err.message);
      }
      outputChannel.show(true);
      void vscode.window.showErrorMessage(MESSAGES.assembleFailed(program.errors.length));
      return;
    }

    const pty = new Comet2Pseudoterminal({
      fileName,
      program,
      mode,
      uninitializedFill: cometCfg.uninitializedFill,
      maxSteps: cometCfg.maxSteps,
      dumpLines: cometCfg.dumpLines,
    });
    const terminal = vscode.window.createTerminal({
      name: mode === 'run' ? `COMET2: ${fileName}` : `COMET2 (comet>): ${fileName}`,
      pty,
    });
    terminal.show(false);
  };

  const runCmd = vscode.commands.registerCommand('casl2.run', () => {
    launchComet2Terminal('run');
  });

  const runInteractiveCmd = vscode.commands.registerCommand('casl2.runInteractive', () => {
    launchComet2Terminal('interactive');
  });

  const debugConfigProvider = vscode.debug.registerDebugConfigurationProvider(
    'casl2',
    new Casl2DebugConfigurationProvider(outputChannel)
  );
  const debugAdapterFactory = vscode.debug.registerDebugAdapterDescriptorFactory(
    'casl2',
    new Casl2DebugAdapterDescriptorFactory()
  );

  const debugCmd = vscode.commands.registerCommand('casl2.debug', async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'casl2') {
      void vscode.window.showInformationMessage(MESSAGES.noActiveCasl2Editor);
      return;
    }

    const folder = vscode.workspace.getWorkspaceFolder(editor.document.uri);
    const cometCfg = loadComet2Config(editor.document.uri, outputChannel);
    const programPath =
      editor.document.uri.scheme === 'file'
        ? editor.document.fileName
        : editor.document.uri.toString();

    await vscode.debug.startDebugging(
      folder,
      {
        type: 'casl2',
        request: 'launch',
        name: `CASL2: ${getBaseName(programPath)}`,
        program: programPath,
        stopOnEntry: true,
        labelScope: cometCfg.labelScope,
        uninitializedFill: cometCfg.uninitializedFill,
        maxSteps: cometCfg.maxSteps,
        dumpLines: cometCfg.dumpLines,
      },
      { suppressSaveBeforeStart: true }
    );
  });

  const assembleListingCmd = vscode.commands.registerCommand('casl2.assembleListing', async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'casl2') {
      void vscode.window.showInformationMessage(MESSAGES.noActiveCasl2Editor);
      return;
    }
    const cometCfg = loadComet2Config(editor.document.uri, outputChannel);
    const program = assembleCasl2(editor.document.getText(), {
      labelScope: cometCfg.labelScope,
    });
    const fileName = editor.document.isUntitled
      ? 'untitled.cas'
      : getBaseName(editor.document.fileName || editor.document.uri.toString());

    if (program.errors.length > 0) {
      outputChannel.clear();
      outputChannel.appendLine(`=== ${fileName} アセンブルエラー ===`);
      for (const err of program.errors) {
        outputChannel.appendLine(err.message);
      }
      outputChannel.show(true);
      void vscode.window.showErrorMessage(MESSAGES.assembleFailed(program.errors.length));
      return;
    }

    const listingText = formatAssembleListing(program, fileName);
    const doc = await vscode.workspace.openTextDocument({
      language: 'plaintext',
      content: listingText,
    });
    await vscode.window.showTextDocument(doc, { preview: false });
  });

  context.subscriptions.push(
    openListener,
    visibleEditorsListener,
    activeEditorListener,
    changeListener,
    closeListener,
    configListener,
    snippetCompletionProvider,
    hoverProvider,
    docFormatter,
    rangeFormatter,
    formatDocCmd,
    formatSelectionCmd,
    tabAlignCmd,
    shiftTabAlignCmd,
    runCmd,
    runInteractiveCmd,
    debugCmd,
    debugConfigProvider,
    debugAdapterFactory,
    assembleListingCmd
  );
}

/**
 * VS Code 拡張機能の無効化エントリポイント
 */
export function deactivate(): void {
  // リソースは context.subscriptions 経由で解放される
}
