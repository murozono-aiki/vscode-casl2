import * as vscode from 'vscode';
import { getCasl2QuickFixes } from './casl2/codeActions';
import { Casl2CompletionKind, getCasl2Completions } from './casl2/completion';
import { formatCasl2Text } from './casl2/formatter';
import { getCasl2Hover } from './casl2/hover';
import { isTabIndentedCasl2Document } from './casl2/indentation';
import { getCasl2SignatureHelp } from './casl2/signatureHelp';
import {
  analyzeCasl2Document,
  Casl2SymbolKind,
  getCasl2FoldingRanges,
} from './casl2/symbols';
import {
  computeShiftTabAlign,
  computeTabAlign,
  shouldAlignAfterSuggestionAccept,
} from './casl2/tabAlignment';
import { AlignmentConfig } from './casl2/types';
import { validateCasl2Document } from './casl2/validator';
import { assembleCasl2, formatAssembleListing } from './comet2/assembler';
import { normalizePathKey } from './comet2/debugSession';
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
const CASL2_LISTING_SCHEME = 'casl2-listing';

class Casl2ListingContentProvider implements vscode.TextDocumentContentProvider {
  private readonly onDidChangeEmitter = new vscode.EventEmitter<vscode.Uri>();
  public readonly onDidChange: vscode.Event<vscode.Uri> = this.onDidChangeEmitter.event;
  private readonly contents = new Map<string, string>();

  public getListingUri(fileName: string): vscode.Uri {
    const base = getBaseName(fileName).replace(/\.[^/.]+$/, '') || 'program';
    return vscode.Uri.from({
      scheme: CASL2_LISTING_SCHEME,
      path: `/${base}.casl2lst`,
    });
  }

  public updateListing(fileName: string, content: string): vscode.Uri {
    const uri = this.getListingUri(fileName);
    this.contents.set(uri.toString(), content);
    this.onDidChangeEmitter.fire(uri);
    return uri;
  }

  public provideTextDocumentContent(uri: vscode.Uri): string {
    return this.contents.get(uri.toString()) ?? '';
  }

  public dispose(): void {
    this.onDidChangeEmitter.dispose();
  }
}

function isUriString(value: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value) && !/^[a-zA-Z]:[\\/]/.test(value);
}

function resolveRemoteBaseUri(folder?: vscode.WorkspaceFolder): vscode.Uri | undefined {
  if (folder && folder.uri.scheme !== 'file') {
    return folder.uri;
  }
  const activeUri = vscode.window.activeTextEditor?.document.uri;
  if (activeUri && activeUri.scheme !== 'file') {
    return activeUri;
  }
  return vscode.workspace.workspaceFolders?.find((f) => f.uri.scheme !== 'file')?.uri;
}

async function readCasl2ProgramForListing(
  programPath: string,
  workspaceFolder?: vscode.WorkspaceFolder
): Promise<{ text: string; fileName: string; uri?: vscode.Uri } | null> {
  const targetKey = normalizePathKey(programPath);
  const openDoc = vscode.workspace.textDocuments.find(
    (doc) =>
      doc.uri.toString() === programPath ||
      normalizePathKey(doc.uri.fsPath) === targetKey ||
      normalizePathKey(doc.uri.path) === targetKey
  );
  if (openDoc) {
    const fileName = openDoc.isUntitled
      ? 'untitled.cas'
      : getBaseName(openDoc.fileName || openDoc.uri.toString());
    return { text: openDoc.getText(), fileName, uri: openDoc.uri };
  }

  let uri: vscode.Uri;
  if (isUriString(programPath)) {
    uri = vscode.Uri.parse(programPath);
  } else if (programPath.startsWith('/')) {
    const remoteBase = resolveRemoteBaseUri(workspaceFolder);
    uri = remoteBase
      ? remoteBase.with({ path: programPath })
      : vscode.Uri.file(programPath);
  } else {
    uri = vscode.Uri.file(programPath);
  }

  try {
    const raw = await vscode.workspace.fs.readFile(uri);
    return {
      text: new TextDecoder('utf-8').decode(raw),
      fileName: getBaseName(programPath),
      uri,
    };
  } catch {
    return null;
  }
}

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

  if (direction === 'forward' && nextSelections.length === 1) {
    const pos = nextSelections[0].active;
    if (getCasl2SignatureHelp(editor.document.getText(), pos.line, pos.character)) {
      void vscode.commands.executeCommand('editor.action.triggerParameterHints');
    }
  }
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

  const mapCompletionKind = (kind: Casl2CompletionKind): vscode.CompletionItemKind => {
    switch (kind) {
      case 'snippet':
        return vscode.CompletionItemKind.Snippet;
      case 'instruction':
        return vscode.CompletionItemKind.Keyword;
      case 'macro':
        return vscode.CompletionItemKind.Function;
      case 'register':
        return vscode.CompletionItemKind.Variable;
      case 'label':
        return vscode.CompletionItemKind.Constant;
    }
  };

  const mapSymbolKind = (kind: Casl2SymbolKind): vscode.SymbolKind => {
    switch (kind) {
      case 'program':
        return vscode.SymbolKind.Module;
      case 'constant':
        return vscode.SymbolKind.Constant;
      case 'variable':
        return vscode.SymbolKind.Variable;
      case 'label':
        return vscode.SymbolKind.Function;
    }
  };

  const completionProvider = vscode.languages.registerCompletionItemProvider(
    CASL2_SELECTOR,
    {
      provideCompletionItems(
        document: vscode.TextDocument,
        position: vscode.Position
      ): vscode.CompletionItem[] {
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
        const labelScope = loadLabelScope(document.uri);
        const items = getCasl2Completions(
          document.getText(),
          position.line,
          position.character,
          config,
          { labelScope }
        );

        return items.map((spec) => {
          const item = new vscode.CompletionItem(spec.label, mapCompletionKind(spec.kind));
          item.detail = spec.detail;
          item.sortText = spec.sortText;
          item.insertText = spec.isSnippet
            ? new vscode.SnippetString(spec.insertText)
            : spec.insertText;
          item.documentation = new vscode.MarkdownString(spec.documentationMarkdown);
          return item;
        });
      },
    },
    ','
  );

  const signatureHelpProvider = vscode.languages.registerSignatureHelpProvider(
    CASL2_SELECTOR,
    {
      provideSignatureHelp(
        document: vscode.TextDocument,
        position: vscode.Position
      ): vscode.SignatureHelp | undefined {
        const res = getCasl2SignatureHelp(
          document.getText(),
          position.line,
          position.character
        );
        if (!res) {
          return undefined;
        }
        const help = new vscode.SignatureHelp();
        help.activeSignature = res.activeSignature;
        help.activeParameter = res.activeParameter;
        help.signatures = res.signatures.map((sig) => {
          const sigInfo = new vscode.SignatureInformation(
            sig.label,
            new vscode.MarkdownString(sig.documentation)
          );
          sigInfo.parameters = sig.parameters.map(
            (p) =>
              new vscode.ParameterInformation(
                p.label,
                new vscode.MarkdownString(p.documentation)
              )
          );
          return sigInfo;
        });
        return help;
      },
    },
    { triggerCharacters: [' ', '\t', ','], retriggerCharacters: [',', ' '] }
  );

  const hoverProvider = vscode.languages.registerHoverProvider(CASL2_SELECTOR, {
    provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
      const enabled = vscode.workspace
        .getConfiguration('casl2', document.uri)
        .get<boolean>('hover.enabled', true);
      if (!enabled) {
        return undefined;
      }
      const info = getCasl2Hover(document.getText(), position.line, position.character, {
        labelScope: loadLabelScope(document.uri),
      });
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

  const definitionProvider = vscode.languages.registerDefinitionProvider(CASL2_SELECTOR, {
    provideDefinition(
      document: vscode.TextDocument,
      position: vscode.Position
    ): vscode.Location | undefined {
      const idx = analyzeCasl2Document(document.getText(), {
        labelScope: loadLabelScope(document.uri),
      });
      const def = idx.resolveDefinitionAt(position.line, position.character);
      if (!def) {
        return undefined;
      }
      return new vscode.Location(
        document.uri,
        new vscode.Range(def.line, def.startChar, def.line, def.endChar)
      );
    },
  });

  const referenceProvider = vscode.languages.registerReferenceProvider(CASL2_SELECTOR, {
    provideReferences(
      document: vscode.TextDocument,
      position: vscode.Position,
      context: vscode.ReferenceContext
    ): vscode.Location[] {
      const idx = analyzeCasl2Document(document.getText(), {
        labelScope: loadLabelScope(document.uri),
      });
      const refs = idx.findReferencesAt(
        position.line,
        position.character,
        context.includeDeclaration
      );
      return refs.map(
        (r) =>
          new vscode.Location(
            document.uri,
            new vscode.Range(r.line, r.startChar, r.line, r.endChar)
          )
      );
    },
  });

  const documentHighlightProvider = vscode.languages.registerDocumentHighlightProvider(
    CASL2_SELECTOR,
    {
      provideDocumentHighlights(
        document: vscode.TextDocument,
        position: vscode.Position
      ): vscode.DocumentHighlight[] {
        const idx = analyzeCasl2Document(document.getText(), {
          labelScope: loadLabelScope(document.uri),
        });
        const hits = idx.findHighlightsAt(position.line, position.character);
        return hits.map(
          (h) =>
            new vscode.DocumentHighlight(
              new vscode.Range(h.line, h.startChar, h.line, h.endChar),
              h.role === 'definition' || h.role === 'write'
                ? vscode.DocumentHighlightKind.Write
                : vscode.DocumentHighlightKind.Read
            )
        );
      },
    }
  );

  const renameProvider = vscode.languages.registerRenameProvider(CASL2_SELECTOR, {
    prepareRename(
      document: vscode.TextDocument,
      position: vscode.Position
    ): vscode.Range | { range: vscode.Range; placeholder: string } {
      const idx = analyzeCasl2Document(document.getText(), {
        labelScope: loadLabelScope(document.uri),
      });
      const prep = idx.prepareRenameAt(position.line, position.character);
      if (!prep) {
        throw new Error('カーソル位置のトークンは名前変更できません（定義済みのラベルのみ対象です）。');
      }
      return {
        range: new vscode.Range(prep.line, prep.startChar, prep.line, prep.endChar),
        placeholder: prep.name,
      };
    },
    provideRenameEdits(
      document: vscode.TextDocument,
      position: vscode.Position,
      newName: string
    ): vscode.WorkspaceEdit {
      const idx = analyzeCasl2Document(document.getText(), {
        labelScope: loadLabelScope(document.uri),
      });
      const res = idx.computeRenameEdits(position.line, position.character, newName);
      if (res.error) {
        throw new Error(res.error);
      }
      const wsEdit = new vscode.WorkspaceEdit();
      for (const edit of res.edits) {
        wsEdit.replace(
          document.uri,
          new vscode.Range(edit.line, edit.startChar, edit.line, edit.endChar),
          edit.newText
        );
      }
      return wsEdit;
    },
  });

  const documentSymbolProvider = vscode.languages.registerDocumentSymbolProvider(CASL2_SELECTOR, {
    provideDocumentSymbols(document: vscode.TextDocument): vscode.DocumentSymbol[] {
      const idx = analyzeCasl2Document(document.getText(), {
        labelScope: loadLabelScope(document.uri),
      });
      const result: vscode.DocumentSymbol[] = [];

      for (const unit of idx.units) {
        const endLineText = document.lineAt(unit.endLine).text;
        const unitRange = new vscode.Range(
          unit.startLine,
          0,
          unit.endLine,
          endLineText.length
        );
        const selRange = new vscode.Range(
          unit.startLine,
          unit.startSpan.startChar,
          unit.startLine,
          unit.startSpan.endChar
        );
        const unitSymbol = new vscode.DocumentSymbol(
          unit.name,
          'START〜END',
          vscode.SymbolKind.Module,
          unitRange,
          selRange
        );

        for (const def of idx.definitions) {
          if (def.unitIndex !== unit.unitIndex || def.isEntry) {
            continue;
          }
          const lineLen = document.lineAt(def.line).text.length;
          const child = new vscode.DocumentSymbol(
            def.name,
            def.opcode,
            mapSymbolKind(def.kind),
            new vscode.Range(def.line, 0, def.line, lineLen),
            new vscode.Range(def.line, def.startChar, def.line, def.endChar)
          );
          unitSymbol.children.push(child);
        }

        result.push(unitSymbol);
      }

      for (const def of idx.definitions) {
        if (def.unitIndex !== -1) {
          continue;
        }
        const lineLen = document.lineAt(def.line).text.length;
        result.push(
          new vscode.DocumentSymbol(
            def.name,
            def.opcode,
            mapSymbolKind(def.kind),
            new vscode.Range(def.line, 0, def.line, lineLen),
            new vscode.Range(def.line, def.startChar, def.line, def.endChar)
          )
        );
      }

      return result;
    },
  });

  const codeActionsProvider = vscode.languages.registerCodeActionsProvider(
    CASL2_SELECTOR,
    {
      provideCodeActions(
        document: vscode.TextDocument,
        range: vscode.Range,
        context: vscode.CodeActionContext
      ): vscode.CodeAction[] {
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
        const text = document.getText();
        const allDiags = validateCasl2Document(text, {
          labelScope: loadLabelScope(document.uri),
        });
        const relevantDiags = allDiags.filter(
          (d) =>
            (d.line >= range.start.line && d.line <= range.end.line) ||
            d.code === 'CASL2-W003'
        );
        const quickFixes = getCasl2QuickFixes(text, relevantDiags, config);

        return quickFixes.map((fix) => {
          const action = new vscode.CodeAction(fix.title, vscode.CodeActionKind.QuickFix);
          action.isPreferred = fix.isPreferred;
          const wsEdit = new vscode.WorkspaceEdit();
          for (const edit of fix.edits) {
            wsEdit.replace(
              document.uri,
              new vscode.Range(edit.line, edit.startChar, edit.line, edit.endChar),
              edit.newText
            );
          }
          action.edit = wsEdit;
          const matchedVscodeDiags = context.diagnostics.filter(
            (vd) => vd.code === fix.diagnosticCode
          );
          if (matchedVscodeDiags.length > 0) {
            action.diagnostics = matchedVscodeDiags;
          }
          return action;
        });
      },
    },
    { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }
  );

  const foldingRangeProvider = vscode.languages.registerFoldingRangeProvider(CASL2_SELECTOR, {
    provideFoldingRanges(document: vscode.TextDocument): vscode.FoldingRange[] {
      return getCasl2FoldingRanges(document.getText()).map(
        (r) =>
          new vscode.FoldingRange(
            r.startLine,
            r.endLine,
            r.kind === 'comment'
              ? vscode.FoldingRangeKind.Comment
              : vscode.FoldingRangeKind.Region
          )
      );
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

  const acceptSuggestionAndAlignCmd = vscode.commands.registerCommand(
    'casl2.acceptSuggestionAndAlign',
    async () => {
      try {
        const beforeEditor = vscode.window.activeTextEditor;
        const beforeLineCount = beforeEditor?.document.lineCount ?? 0;
        await vscode.commands.executeCommand('acceptSelectedSuggestion');
        const editor = vscode.window.activeTextEditor;
        if (
          !editor ||
          editor.document.languageId !== 'casl2' ||
          editor.document.lineCount !== beforeLineCount ||
          editor.selections.length !== 1 ||
          !editor.selection.isEmpty
        ) {
          return;
        }
        const pos = editor.selection.active;
        const lineText = editor.document.lineAt(pos.line).text;
        if (shouldAlignAfterSuggestionAccept(lineText, pos.character)) {
          await handleTabCommand('forward', outputChannel);
        }
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        outputChannel.appendLine(MESSAGES.tabAlignError(detail));
      }
    }
  );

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

  const listingProvider = new Casl2ListingContentProvider();
  const listingProviderRegistration = vscode.workspace.registerTextDocumentContentProvider(
    CASL2_LISTING_SCHEME,
    listingProvider
  );

  const showAssembleListingDocument = async (
    fileName: string,
    listingText: string,
    showOptions: vscode.TextDocumentShowOptions
  ): Promise<void> => {
    const uri = listingProvider.updateListing(fileName, listingText);
    let doc = await vscode.workspace.openTextDocument(uri);
    if (
      doc.languageId !== 'casl2-listing' &&
      typeof vscode.languages.setTextDocumentLanguage === 'function'
    ) {
      doc = await vscode.languages.setTextDocumentLanguage(doc, 'casl2-listing');
    }
    await vscode.window.showTextDocument(doc, showOptions);
  };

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

    const alignCfg = loadAlignmentConfig(editor.document.uri, outputChannel, editor.options);
    const listingText = formatAssembleListing(program, fileName, {
      alignmentConfig: alignCfg,
    });
    await showAssembleListingDocument(fileName, listingText, { preview: false });
  });

  const debugStartListener = vscode.debug.onDidStartDebugSession(async (session) => {
    if (session.type !== 'casl2') {
      return;
    }
    const programPath =
      typeof session.configuration?.program === 'string'
        ? session.configuration.program
        : undefined;
    if (!programPath) {
      return;
    }
    const source = await readCasl2ProgramForListing(programPath, session.workspaceFolder);
    if (!source) {
      return;
    }
    const scopeUri = source.uri ?? session.workspaceFolder?.uri;
    const showOnStart = vscode.workspace
      .getConfiguration('casl2', scopeUri)
      .get<boolean>('debug.showAssembleListingOnStart', true);
    if (!showOnStart) {
      return;
    }

    const configLabelScope =
      session.configuration?.labelScope === 'local' ||
      session.configuration?.labelScope === 'global'
        ? session.configuration.labelScope
        : loadLabelScope(scopeUri);
    const program = assembleCasl2(source.text, { labelScope: configLabelScope });
    if (program.errors.length > 0) {
      return;
    }

    const alignCfg = loadAlignmentConfig(scopeUri, outputChannel);
    const listingText = formatAssembleListing(program, source.fileName, {
      alignmentConfig: alignCfg,
    });
    const listingUri = listingProvider.getListingUri(source.fileName);
    const existingEditor = vscode.window.visibleTextEditors.find(
      (e) => e.document.uri.toString() === listingUri.toString()
    );
    await showAssembleListingDocument(source.fileName, listingText, {
      viewColumn: existingEditor?.viewColumn ?? vscode.ViewColumn.Beside,
      preserveFocus: true,
      preview: true,
    });
  });

  context.subscriptions.push(
    openListener,
    visibleEditorsListener,
    activeEditorListener,
    changeListener,
    closeListener,
    configListener,
    completionProvider,
    signatureHelpProvider,
    hoverProvider,
    definitionProvider,
    referenceProvider,
    documentHighlightProvider,
    renameProvider,
    documentSymbolProvider,
    codeActionsProvider,
    foldingRangeProvider,
    docFormatter,
    rangeFormatter,
    formatDocCmd,
    formatSelectionCmd,
    tabAlignCmd,
    shiftTabAlignCmd,
    acceptSuggestionAndAlignCmd,
    runCmd,
    runInteractiveCmd,
    debugCmd,
    debugConfigProvider,
    debugAdapterFactory,
    listingProvider,
    listingProviderRegistration,
    assembleListingCmd,
    debugStartListener
  );
}

/**
 * VS Code 拡張機能の無効化エントリポイント
 */
export function deactivate(): void {
  // リソースは context.subscriptions 経由で解放される
}
