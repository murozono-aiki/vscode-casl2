import * as vscode from 'vscode';
import { formatCasl2Text } from './casl2/formatter';
import { getCasl2Hover } from './casl2/hover';
import {
  CASL2_SNIPPETS,
  renderCasl2SnippetBody,
  renderCasl2SnippetPreview,
} from './casl2/snippets';
import { computeShiftTabAlign, computeTabAlign } from './casl2/tabAlignment';
import { AlignmentConfig } from './casl2/types';
import { validateCasl2Document } from './casl2/validator';
import { loadAlignmentConfig } from './config';
import { MESSAGES } from './messages';

const CASL2_SELECTOR: vscode.DocumentSelector = { language: 'casl2' };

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

  const config = loadAlignmentConfig(editor.document.uri, outputChannel);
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

  const items = validateCasl2Document(document.getText());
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

function syncEditorIndentOptions(
  editor: vscode.TextEditor | undefined,
  outputChannel?: vscode.OutputChannel
): void {
  if (!editor || editor.document.languageId !== 'casl2') {
    return;
  }
  const config = loadAlignmentConfig(editor.document.uri, outputChannel);
  const desiredInsertSpaces = config.indentStyle !== 'tabs';
  if (
    editor.options.insertSpaces !== desiredInsertSpaces ||
    editor.options.tabSize !== config.tabSize
  ) {
    editor.options = {
      ...editor.options,
      insertSpaces: desiredInsertSpaces,
      tabSize: config.tabSize,
    };
  }
}

/**
 * VS Code 拡張機能の有効化エントリポイント
 */
export function activate(context: vscode.ExtensionContext): void {
  const outputChannel = vscode.window.createOutputChannel(MESSAGES.outputChannelName);
  const diagnosticCollection = vscode.languages.createDiagnosticCollection('casl2');
  context.subscriptions.push(outputChannel, diagnosticCollection);

  for (const doc of vscode.workspace.textDocuments) {
    updateDiagnostics(doc, diagnosticCollection);
  }
  for (const editor of vscode.window.visibleTextEditors) {
    syncEditorIndentOptions(editor, outputChannel);
  }

  const openListener = vscode.workspace.onDidOpenTextDocument((doc) => {
    updateDiagnostics(doc, diagnosticCollection);
  });
  const changeListener = vscode.workspace.onDidChangeTextDocument((event) => {
    updateDiagnostics(event.document, diagnosticCollection);
  });
  const closeListener = vscode.workspace.onDidCloseTextDocument((doc) => {
    diagnosticCollection.delete(doc.uri);
  });
  const activeEditorListener = vscode.window.onDidChangeActiveTextEditor((editor) => {
    syncEditorIndentOptions(editor, outputChannel);
  });
  const visibleEditorsListener = vscode.window.onDidChangeVisibleTextEditors((editors) => {
    for (const editor of editors) {
      syncEditorIndentOptions(editor, outputChannel);
    }
  });
  const configListener = vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration('casl2.diagnostics')) {
      for (const doc of vscode.workspace.textDocuments) {
        updateDiagnostics(doc, diagnosticCollection);
      }
    }
    if (event.affectsConfiguration('casl2.alignment')) {
      for (const editor of vscode.window.visibleTextEditors) {
        syncEditorIndentOptions(editor, outputChannel);
      }
    }
  });

  const snippetCompletionProvider = vscode.languages.registerCompletionItemProvider(
    CASL2_SELECTOR,
    {
      provideCompletionItems(document: vscode.TextDocument): vscode.CompletionItem[] {
        const activeEditor = vscode.window.activeTextEditor;
        if (activeEditor && activeEditor.document.uri.toString() === document.uri.toString()) {
          syncEditorIndentOptions(activeEditor, outputChannel);
        }
        const config = loadAlignmentConfig(document.uri, outputChannel);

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
    provideDocumentFormattingEdits(document: vscode.TextDocument): vscode.TextEdit[] {
      const config = loadAlignmentConfig(document.uri, outputChannel);
      const lastLine = Math.max(0, document.lineCount - 1);
      return computeLineEdits(document, config, 0, lastLine, outputChannel);
    },
  });

  const rangeFormatter = vscode.languages.registerDocumentRangeFormattingEditProvider(
    CASL2_SELECTOR,
    {
      provideDocumentRangeFormattingEdits(
        document: vscode.TextDocument,
        range: vscode.Range
      ): vscode.TextEdit[] {
        const config = loadAlignmentConfig(document.uri, outputChannel);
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
      const config = loadAlignmentConfig(editor.document.uri, outputChannel);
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
      const config = loadAlignmentConfig(editor.document.uri, outputChannel);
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

  context.subscriptions.push(
    openListener,
    changeListener,
    closeListener,
    activeEditorListener,
    visibleEditorsListener,
    configListener,
    snippetCompletionProvider,
    hoverProvider,
    docFormatter,
    rangeFormatter,
    formatDocCmd,
    formatSelectionCmd,
    tabAlignCmd,
    shiftTabAlignCmd
  );
}

/**
 * VS Code 拡張機能の無効化エントリポイント
 */
export function deactivate(): void {
  // リソースは context.subscriptions 経由で解放される
}
