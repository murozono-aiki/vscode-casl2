import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';

suite('CASL2 VS Code Extension Integration Tests', () => {
  test('.cas ドキュメントで casl2 言語認識・拡張機能有効化が行われること', async () => {
    const doc = await vscode.workspace.openTextDocument({
      language: 'casl2',
      content: 'MAIN\tSTART\n\tRET\n\tEND\n',
    });
    const editor = await vscode.window.showTextDocument(doc);
    assert.equal(editor.document.languageId, 'casl2');

    const ext = vscode.extensions.getExtension('riyoddoo.vscode-casl2');
    assert.ok(ext, '拡張機能 riyoddoo.vscode-casl2 が見つかりませんでした');
    await ext.activate();
    assert.equal(ext.isActive, true);
  });

  test('casl2.formatDocument および元に戻す (undo) が正しく動作すること', async () => {
    const original = [
      'MAIN\tSTART\t; start',
      '   LD\tGR1,VAL ; load',
      "MSG\tDC   'A   B' ; lit",
      '\tEND',
    ].join('\n');

    const doc = await vscode.workspace.openTextDocument({
      language: 'casl2',
      content: original,
    });
    const editor = await vscode.window.showTextDocument(doc);

    await vscode.commands.executeCommand('casl2.formatDocument');
    const expected = [
      'MAIN    START                   ; start',
      '        LD      GR1,VAL         ; load',
      "MSG     DC      'A   B'         ; lit",
      '        END',
    ].join('\n');
    assert.equal(editor.document.getText(), expected);

    await vscode.commands.executeCommand('undo');
    assert.equal(editor.document.getText(), original);
  });

  test('casl2.formatSelection が選択範囲の行のみ整形すること', async () => {
    const original = [
      'MAIN\tSTART',
      '   LD\tGR1,GR2',
      '\tRET',
    ].join('\n');

    const doc = await vscode.workspace.openTextDocument({
      language: 'casl2',
      content: original,
    });
    const editor = await vscode.window.showTextDocument(doc);
    editor.selection = new vscode.Selection(1, 0, 1, 5);

    await vscode.commands.executeCommand('casl2.formatSelection');
    assert.equal(
      editor.document.getText(),
      ['MAIN\tSTART', '        LD      GR1,GR2', '\tRET'].join('\n')
    );
  });

  test('casl2.tabAlign と casl2.shiftTabAlign が実エディタ上で動作すること', async () => {
    const doc = await vscode.workspace.openTextDocument({
      language: 'casl2',
      content: '\nMAIN\n        LD',
    });
    const editor = await vscode.window.showTextDocument(doc);

    // 1行目: 空行で Tab -> 8列目
    editor.selection = new vscode.Selection(0, 0, 0, 0);
    await vscode.commands.executeCommand('casl2.tabAlign');
    assert.equal(editor.document.lineAt(0).text, '        ');
    assert.equal(editor.selection.active.character, 8);

    // 2行目: ラベル後の Tab -> 8列目
    editor.selection = new vscode.Selection(1, 4, 1, 4);
    await vscode.commands.executeCommand('casl2.tabAlign');
    assert.equal(editor.document.lineAt(1).text, 'MAIN    ');
    assert.equal(editor.selection.active.character, 8);

    // 3行目: 命令後の Tab -> 16列目、続けて Shift+Tab -> 命令末尾へ戻る
    editor.selection = new vscode.Selection(2, 10, 2, 10);
    await vscode.commands.executeCommand('casl2.tabAlign');
    assert.equal(editor.document.lineAt(2).text, '        LD      ');
    assert.equal(editor.selection.active.character, 16);

    await vscode.commands.executeCommand('casl2.shiftTabAlign');
    assert.equal(editor.document.lineAt(2).text, '        LD');
    assert.equal(editor.selection.active.character, 10);
  });

  test('リアルタイム診断が不正な CASL2 コードに対してエラー波線を出力し、正しいコードでは 0 件になること', async () => {
    const invalidDoc = await vscode.workspace.openTextDocument({
      language: 'casl2',
      content: [
        'MAIN    START',
        '1BAD    NOP',
        'TOOLONGLB NOP',
        '        LD      GR8,GR0',
        '        LD      GR1,VAL,GR0',
        '        JMP     MAIN',
        'VAL     DC      1',
        '        END',
      ].join('\n'),
    });
    await vscode.window.showTextDocument(invalidDoc);

    const invalidDiags = vscode.languages.getDiagnostics(invalidDoc.uri);
    assert.ok(invalidDiags.length >= 5, `Expected >= 5 diagnostics, got ${invalidDiags.length}`);
    assert.ok(invalidDiags.every((d) => d.severity === vscode.DiagnosticSeverity.Error));

    const validDoc = await vscode.workspace.openTextDocument({
      language: 'casl2',
      content: ['MAIN    START', '        LD      GR1,=1', '        RET', '        END'].join('\n'),
    });
    await vscode.window.showTextDocument(validDoc);

    const validDiags = vscode.languages.getDiagnostics(validDoc.uri);
    assert.equal(validDiags.length, 0);
  });

  test('VS Code の「インデントの選択」(editor.options) に応じて動的スニペット・Tab揃え・整形がタブ／スペースを切り替えること', async () => {
    const doc = await vscode.workspace.openTextDocument({
      language: 'casl2',
      content: '',
    });
    const editor = await vscode.window.showTextDocument(doc);

    // 1. 「インデントの選択」でタブによるインデント (tabSize=8) を選択した場合
    editor.options = { insertSpaces: false, tabSize: 8 };

    const tabList = await vscode.commands.executeCommand<vscode.CompletionList>(
      'vscode.executeCompletionItemProvider',
      doc.uri,
      new vscode.Position(0, 0)
    );
    const startTabItem = tabList.items.find((item) => item.label === 'start');
    const subTabItem = tabList.items.find((item) => item.label === 'sub');
    assert.ok(startTabItem && startTabItem.insertText instanceof vscode.SnippetString);
    assert.ok(subTabItem && subTabItem.insertText instanceof vscode.SnippetString);
    assert.ok(subTabItem.insertText.value.includes('\tRPUSH\t\t\t; レジスタ退避'));

    await editor.insertSnippet(startTabItem.insertText, new vscode.Position(0, 0));
    assert.equal(
      editor.document.getText().replace(/\r\n/g, '\n'),
      'MAIN\tSTART\t\n\tNOP\n\tRET\n\tEND'
    );

    // 2. スペースによるインデント (tabSize=8) に戻して Tab揃え・整形・スニペットを確認
    editor.options = { insertSpaces: true, tabSize: 8 };
    await vscode.commands.executeCommand('casl2.formatDocument');
    assert.equal(
      editor.document.getText().replace(/\r\n/g, '\n'),
      'MAIN    START\n        NOP\n        RET\n        END'
    );

    const spaceList = await vscode.commands.executeCommand<vscode.CompletionList>(
      'vscode.executeCompletionItemProvider',
      doc.uri,
      new vscode.Position(0, 0)
    );
    const startSpaceItem = spaceList.items.find((item) => item.label === 'start');
    assert.ok(startSpaceItem && startSpaceItem.insertText instanceof vscode.SnippetString);
    assert.equal(startSpaceItem.insertText.value.includes('\t'), false);
  });

  test('HoverProvider が命令・レジスタ・ラベルの情報を返し、注釈内では返さないこと', async () => {
    const doc = await vscode.workspace.openTextDocument({
      language: 'casl2',
      content: [
        'MAIN    START',
        '        ADDA    GR1,VAL         ; ADDA comment',
        '        PUSH    0,GR0',
        '        RET',
        'VAL     DC      10',
        '        END',
      ].join('\n'),
    });
    await vscode.window.showTextDocument(doc);

    const addaHovers = await vscode.commands.executeCommand<vscode.Hover[]>(
      'vscode.executeHoverProvider',
      doc.uri,
      new vscode.Position(1, 9)
    );
    assert.ok(addaHovers.length > 0);
    const addaText = (addaHovers[0].contents[0] as vscode.MarkdownString).value;
    assert.ok(addaText.includes('ADDA') && addaText.includes('算術加算'));

    const gr0Hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
      'vscode.executeHoverProvider',
      doc.uri,
      new vscode.Position(2, 19)
    );
    assert.ok(gr0Hovers.length > 0);
    const gr0Text = (gr0Hovers[0].contents[0] as vscode.MarkdownString).value;
    assert.ok(gr0Text.includes('GR0') && gr0Text.includes('不可'));

    const valHovers = await vscode.commands.executeCommand<vscode.Hover[]>(
      'vscode.executeHoverProvider',
      doc.uri,
      new vscode.Position(1, 21)
    );
    assert.ok(valHovers.length > 0);
    const valText = (valHovers[0].contents[0] as vscode.MarkdownString).value;
    assert.ok(valText.includes('VAL') && valText.includes('5行目'));

    const commentHovers = await vscode.commands.executeCommand<vscode.Hover[]>(
      'vscode.executeHoverProvider',
      doc.uri,
      new vscode.Position(1, 35)
    );
    assert.equal(commentHovers.length, 0);
  });

  test('vscode.executeFormatDocumentProvider と不正設定フォールバックが動作すること', async () => {
    const cfg = vscode.workspace.getConfiguration('casl2');
    await cfg.update('alignment.opcodeColumn', -5, vscode.ConfigurationTarget.Global);
    try {
      const doc = await vscode.workspace.openTextDocument({
        language: 'casl2',
        content: 'MAIN\tSTART\n\tNOP\n\tEND',
      });
      const edits = await vscode.commands.executeCommand<vscode.TextEdit[]>(
        'vscode.executeFormatDocumentProvider',
        doc.uri
      );
      assert.ok(Array.isArray(edits));
      assert.ok(edits.length > 0);
    } finally {
      await cfg.update('alignment.opcodeColumn', undefined, vscode.ConfigurationTarget.Global);
    }
  });

  test('casl2.assembleListing がアセンブル詳細リストを出力し、labelScope 設定変更で診断が切り替わること', async () => {
    const src = [
      'TEST    START',
      '        LAD     GR1,#000f',
      '        LD      GR2,LAB1',
      '        ADDA    GR1,GR2',
      '        RET',
      'LAB1    DC      245',
      '        END',
    ].join('\n');

    const doc = await vscode.workspace.openTextDocument({
      language: 'casl2',
      content: src,
    });
    await vscode.window.showTextDocument(doc);
    await vscode.commands.executeCommand('casl2.assembleListing');

    const listingEditor = vscode.window.activeTextEditor;
    assert.ok(listingEditor);
    const listingText = listingEditor.document.getText();
    assert.ok(listingText.includes('1210 000F'));
    assert.ok(listingText.includes('8100'));
    assert.ok(listingText.includes('DEFINED SYMBOLS'));

    // labelScope 切替による診断検証
    const cfg = vscode.workspace.getConfiguration('casl2');
    const multiDoc = await vscode.workspace.openTextDocument({
      language: 'casl2',
      content: [
        'P1      START',
        'LOOP    NOP',
        '        RET',
        '        END',
        'P2      START',
        'LOOP    NOP',
        '        RET',
        '        END',
      ].join('\n'),
    });
    await vscode.window.showTextDocument(multiDoc);

    try {
      // global (既定) では重複エラーが出る
      assert.ok(vscode.languages.getDiagnostics(multiDoc.uri).length > 0);

      await cfg.update('assembler.labelScope', 'local', vscode.ConfigurationTarget.Global);
      await new Promise<void>((resolve) => setTimeout(resolve, 150));
      assert.equal(vscode.languages.getDiagnostics(multiDoc.uri).length, 0);
    } finally {
      await cfg.update('assembler.labelScope', undefined, vscode.ConfigurationTarget.Global);
    }
  });

  test('Phase 2B DAP デバッガを起動して停止・ステップ・終了できること', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'casl2-dap-'));
    const casPath = path.join(tmpDir, 'sample.cas');
    fs.writeFileSync(
      casPath,
      [
        'MAIN    START',
        '        LAD     GR1,42',
        '        OUT     MSG,LEN',
        '        RET',
        'MSG     DC      \'HELLO\'',
        'LEN     DC      5',
        '        END',
      ].join('\n'),
      'utf8'
    );

    try {
      let startedSession: vscode.DebugSession | undefined;
      const startSub = vscode.debug.onDidStartDebugSession((s) => {
        if (s.type === 'casl2') {
          startedSession = s;
        }
      });

      const terminatedPromise = new Promise<string>((resolve) => {
        const sub = vscode.debug.onDidTerminateDebugSession((s) => {
          if (s.type === 'casl2') {
            sub.dispose();
            resolve(s.id);
          }
        });
      });

      const started = await vscode.debug.startDebugging(
        undefined,
        {
          type: 'casl2',
          request: 'launch',
          name: 'Integration Test Debug',
          program: casPath,
          stopOnEntry: true,
        },
        { suppressSaveBeforeStart: true }
      );
      startSub.dispose();
      assert.equal(started, true);

      const session = startedSession ?? vscode.debug.activeDebugSession;
      assert.ok(session, 'アクティブなデバッグセッションが取得できませんでした');
      assert.equal(session.type, 'casl2');

      const stackResp = (await session.customRequest('stackTrace', {
        threadId: 1,
      })) as { stackFrames: Array<{ id: number; name: string; line: number }> };
      assert.ok(stackResp.stackFrames.length >= 1);
      assert.equal(stackResp.stackFrames[0].line, 2);

      const varsResp = (await session.customRequest('variables', {
        variablesReference: 1,
      })) as { variables: Array<{ name: string; value: string }> };
      const frVar = varsResp.variables.find((v) => v.name === 'FR');
      assert.ok(frVar && frVar.value.includes('<OSZ>'));

      await session.customRequest('continue', { threadId: 1 });
      const terminatedId = await terminatedPromise;
      assert.equal(terminatedId, session.id);
    } finally {
      try {
        fs.rmSync(tmpDir, {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 50,
        });
      } catch {
        // Windows 環境で File Watcher が一時ディレクトリを短時間ロックする場合がある
      }
    }
  });

  test('タブでインデントされた CASL2 ファイルを開いたとき既定でタブ幅 8 が設定され、手動変更は維持されること', async () => {
    const editorCfg = vscode.workspace.getConfiguration('editor');
    await editorCfg.update('tabSize', 4, vscode.ConfigurationTarget.Global);

    try {
      const doc = await vscode.workspace.openTextDocument({
        language: 'casl2',
        content: [
          'MAIN\tSTART',
          '\tLAD\tGR1,0',
          '\tRET',
          '\tEND',
        ].join('\n'),
      });
      const editor = await vscode.window.showTextDocument(doc);
      await new Promise<void>((resolve) => setTimeout(resolve, 100));

      assert.equal(editor.options.insertSpaces, false);
      assert.equal(editor.options.tabSize, 8);

      // ユーザーが手動で「インデントの選択」を変更した場合は上書きしないこと
      editor.options = { insertSpaces: true, tabSize: 4 };
      await vscode.window.showTextDocument(doc);
      await new Promise<void>((resolve) => setTimeout(resolve, 100));
      assert.equal(editor.options.insertSpaces, true);
      assert.equal(editor.options.tabSize, 4);
    } finally {
      await editorCfg.update('tabSize', undefined, vscode.ConfigurationTarget.Global);
    }
  });
});
