# システムフロー (System Flow)

本ドキュメントでは、`vscode-casl2` における主要な処理フロー（Tab 列揃え、ドキュメント／選択範囲整形）および例外・フォールバック処理の流れを記述します。

---

## 1. Tab / Shift+Tab 列揃えシーケンス

```mermaid
sequenceDiagram
    autonumber
    actor User as ユーザー
    participant Keybinding as VS Code キーバインド<br/>(when コンテキスト評価)
    participant Ext as extension.ts<br/>(casl2.tabAlign / shiftTabAlign)
    participant Config as config.ts
    participant Align as tabAlignment.ts<br/>+ lineParser.ts

    User->>Keybinding: Tab / Shift+Tab 押下
    Note over Keybinding: editorLangId == 'casl2'<br/>!inSnippetMode && !suggestWidgetVisible 等
    Keybinding->>Ext: コマンド実行
    alt 複数行選択中
        Ext->>User: 標準 indentLines / outdentLines に委譲
    else 単一行カーソル / 単一行選択
        Ext->>Config: loadAlignmentConfig(doc.uri)
        Config-->>Ext: 検証済み AlignmentConfig (不正値はフォールバック)
        Ext->>Align: computeTabAlign / computeShiftTabAlign(line, cursor, config)
        Align-->>Ext: TabAlignEdit (newLineText, newCursorCharacter)
        Ext->>User: editor.edit で行更新・カーソル移動
    end
```

---

## 2. ドキュメント／選択範囲整形シーケンス

```mermaid
sequenceDiagram
    autonumber
    actor User as ユーザー
    participant VSCode as VS Code フォーマッタ / コマンド
    participant Ext as extension.ts
    participant Config as config.ts
    participant Formatter as formatter.ts + lineParser.ts
    participant Output as OutputChannel (CASL2)

    User->>VSCode: Format Document / Format Selection 実行
    VSCode->>Ext: provideDocumentFormattingEdits 等を呼び出し
    Ext->>Config: loadAlignmentConfig(doc.uri, OutputChannel)
    Config-->>Ext: AlignmentConfig (警告があれば OutputChannel へ出力)
    Ext->>Formatter: formatCasl2Text(text, config, startLine, endLine)
    Formatter->>Formatter: 各行を parseCasl2Line で分解し列揃え生成
    Formatter-->>Ext: FormatResult (formattedLines, diagnostics, skippedLines)
    opt 未閉じ文字リテラル・解釈不能行あり
        Ext->>Output: 警告メッセージ (行番号・理由) を記録
    end
    Ext-->>VSCode: 変更行のみの TextEdit[] を返却 (1回の Ctrl+Z で復元可能)
    VSCode-->>User: エディタ内容を更新
```

---

## 3. 正常系・例外ハンドリング方針

- **正常系フロー**:
  - 1行を `[ラベル部] [命令コード部] [オペランド部] [;注釈部]` に分解し、スペース／タブ混在を解消して設定された列開始位置（デフォルト: ラベル `0`, 命令コード `8`, オペランド `16`, 注釈 `32`）へ揃えます。
  - オペランドを持たない命令（`RET`, `NOP`, `END`, `RPUSH`, `RPOP`）の直後で `Tab` を押下した場合は、オペランド列を経由せず直接注釈列（`32`）へ移動・整列します。
  - 文字列リテラル（`'...'`、`''` エスケープを含む）および注釈（`;` 以降）の内部文字列は改変しません。
  - 空行および `preserveCommentOnlyLines: true` 時の注釈のみ行は既存のインデント構造を尊重します。
  - 編集・オープン・設定変更イベントに応じて `validator.ts` がドキュメント全体を静的検証し、`DiagnosticCollection` 経由で赤・黄の波線を表示します（ラベル省略行の先頭空白欠如 `CASL2-E004` を含む）。`CodeActionsProvider`（`codeActions.ts`）は診断結果に応じたクイックフィックスを提供します。
  - VS Code の「インデントの選択」（`editor.options.insertSpaces` / `tabSize` および `FormattingOptions`）を `config.ts` 経由で読み込み、整形・Tab 揃え・動的スニペットのすべてでタブ／スペースとタブ幅を一致させます。また補完候補表示中の `Tab` は `casl2.acceptSuggestionAndAlign` が候補確定後にオペランドあり命令／ラベル末尾であれば自動で `casl2.tabAlign` を続け、命令後ろのオペランド位置へ移動した際には `signatureHelp.ts` の結果に応じて `editor.action.triggerParameterHints` を呼び出します。
  - `HoverProvider`（`hover.ts`）、`DefinitionProvider`、`ReferenceProvider`、`DocumentHighlightProvider`、`RenameProvider`、`DocumentSymbolProvider`、`FoldingRangeProvider` は `symbols.ts`（`analyzeCasl2Document` / `getCasl2FoldingRanges`）を呼び出し、`labelScope` 設定に従ったナビゲーションとリファクタリングを提供します。
  - COMET2 実行（`casl2.run` / `casl2.runInteractive`）では、`assembleCasl2` が `labelScope` に従って 2 パスアセンブルを行い、成功時に `Comet2Pseudoterminal` 上で `Comet2VM`（既定 `uninitializedFill: "undefined"` 時は `symbolic.ts` の ROBDD エンジンで不定値を追跡し、不定フラグ分岐時はユーザーへ `j/n/s` を確認、不定メモリアクセスは警告付き続行、不定ジャンプ／不定命令フェッチは停止）および `Comet2Repl`（`comet>`、`defaultDumpLines` 適用、`<OSZ>` 表記・`du [ADDR [N]]`・`st [N]` 対応）を起動します。
  - Phase 2B DAP デバッグ（`casl2.debug` / デバッグ構成 `"casl2"`）では、`Casl2DebugAdapter`（`DebugAdapterInlineImplementation`）がリクエストを直列キュー経由で純粋 TypeScript 製 `Casl2DebugSession` へ渡し、`launch` 完了後に `initialized` を通知します。あわせて `onDidStartDebugSession` リスナーと `Casl2ListingContentProvider` が `casl2.debug.showAssembleListingOnStart`（既定 `true`）に応じて整形済みアセンブル詳細リスト（`casl2-listing` 仮想ドキュメント）を隣のペインへ自動表示・更新します。`vscode-remote://` URI と POSIX パスの相互照合、不定フラグ分岐時のモーダル確認ダイアログ、`executableLineToAddress` によるブレークポイントの次命令スナップ、`IN`/`OUT`/`RPUSH`/`RPOP` マクロの 1 ソース行単位ステップ実行、`CALL`/`RET` コールスタック追跡、`GR0`〜`GR7`/`PR`/`SP`/`FR <OSZ>`/ラベルの参照・変更、ホバー・Debug Console 評価、メモリ読み書き、および `vscode.window.showInputBox` による `IN` 入力プロンプトを提供します。
  - タブインデント自動検出・Web 版 VS Code 対応（Phase 2C）では、`extension.ts` が CASL2 エディタの初回表示時に `isTabIndentedCasl2Document` を評価し、タブ主体かつ未初期化であれば `editor.options = { insertSpaces: false, tabSize: resolveCasl2DefaultTabSize(...) }`（既定 8）を適用します。また仮想ワークスペース・ブラウザホスト（`vscode.dev`）でも `vscode.workspace.fs` / `TextDecoder` / 純粋 Base64 / `setTimeout` により同一コードがそのまま動作します。
- **例外・境界値ハンドリング**:
  - **未閉じ文字リテラル（例: `'ABC`）や不正記号開始行**: 例外をスローせず、該当行を破壊的に変更しないよう原文のままスキップし、`DiagnosticItem` として記録した上で `OutputChannel` に日本語警告を出力します。
  - **設定値不正（負数・0・列順序逆転・未知のインデント種別等）**: `normalizeAlignmentConfig` が安全なデフォルト値へフォールバックし、日本語警告を `OutputChannel` に記録します。
  - **長大ラベルや極端な長さの行**: 列位置を超過した場合は `minSeparatorSpaces`（タブモード時は次タブストップ）を保証して後続列を配置し、インデックス範囲外エラーを防止します。
