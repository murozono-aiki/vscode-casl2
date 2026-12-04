import * as assert from 'node:assert/strict';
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
      'MAIN    START               ; start',
      '        LD      GR1,VAL     ; load',
      "MSG     DC      'A   B'     ; lit",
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
});
