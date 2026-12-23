# システムフロー (System Flow)

本ドキュメントでは、`vscode-casl2` における主要な処理フロー（Tab 列揃え、ドキュメント／選択範囲整形、COMET2 実行・DAP デバッグ、`main` プッシュ自動リリース）および例外・フォールバック処理の流れを記述します。

---

## 1. Tab / Shift+Tab 列揃えシーケンス

```mermaid
sequenceDiagram
    autonumber
    actor User as ユーザー
    participant Keybinding as VS Code キーバインド<br/>(when コンテキスト評価)
    participant Ext as extension.ts<br/>(casl2.tabAlign / shiftTabAlign / acceptSuggestionAndAlign)
    participant Config as config.ts
    participant Align as tabAlignment.ts + lineParser.ts

    User->>Keybinding: Tab / Shift+Tab 押下
    alt 補完候補表示中の Tab
        Keybinding->>Ext: casl2.acceptSuggestionAndAlign
        Ext->>Ext: acceptSelectedSuggestion 実行後に列揃え要否判定
    else 通常時の Tab / Shift+Tab
        Keybinding->>Ext: casl2.tabAlign / casl2.shiftTabAlign
    end
    alt 複数行選択中
        Ext->>User: 標準 indentLines / outdentLines に委譲
    else 単一行カーソル / 単一行選択
        Ext->>Config: loadAlignmentConfig(doc.uri)
        Config-->>Ext: 検証済み AlignmentConfig (不正値はフォールバック)
        Ext->>Align: computeTabAlign / computeShiftTabAlign(line, cursor, config)
        Align-->>Ext: TabAlignEdit (newLineText, newCursorCharacter)
        Ext->>User: editor.edit で行更新・カーソル移動 (+ シグネチャヘルプ表示)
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

## 3. COMET2 実行 / DAP デバッグフロー

```mermaid
sequenceDiagram
    autonumber
    actor User as ユーザー
    participant VSCode as VS Code UI / ターミナル
    participant Adapter as comet2Terminal.ts / debugAdapter.ts
    participant Asm as assembler.ts
    participant VM as vm.ts + symbolic.ts<br/>(+ repl.ts / debugSession.ts)

    User->>VSCode: 実行 / comet> 起動 / F5 デバッグ開始
    VSCode->>Adapter: ソース内容と設定を渡す
    Adapter->>Asm: assembleCasl2(source, labelScope)
    Asm-->>Adapter: AssembledProgram (Pass 1.5 START解決・DS行マップ含む)
    Adapter->>VM: Comet2VM 初期化 (スタック底に #==== を配置)
    opt デバッグ開始かつ showAssembleListingOnStart = true
        Adapter-->>VSCode: casl2-listing:/ 仮想ドキュメントを隣ペインに表示
    end
    loop 命令ステップ / 連続実行
        VM->>VM: ROBDD 記号実行 (undefined モード時は不定値追跡)
        alt 不定フラグ分岐
            VM->>Adapter: resolveUndefinedBranch 呼び出し
            Adapter-->>User: j / n / s 選択プロンプト
        else #==== へ遷移 (RET / JUMP / CALL / 分岐)
            VM-->>Adapter: status = 'halted' (PR = #==== [ (OS) ])
        end
    end
    Adapter-->>VSCode: 出力・停止／終了通知
```

---

## 4. `main` プッシュ自動リリースフロー

```mermaid
sequenceDiagram
    autonumber
    actor Dev as 開発者 / エージェント
    participant GH as GitHub (main)
    participant GHA as GitHub Actions<br/>(release.yml)
    participant VSCE as VS Code Marketplace
    participant OVSX as Open VSX Registry
    participant Rel as GitHub Releases

    Dev->>GH: git push origin main
    GH->>GHA: push トリガー起動 (environment: release / id-token: write)
    GHA->>GHA: npm ci / typecheck / lint / test
    GHA->>GHA: package.json から version 抽出 & npm run package (VSIX生成)
    alt 未公開バージョン
        GHA->>VSCE: vsce publish --oidc --skip-duplicate --packagePath <vsix>
    else 公開済み
        GHA->>GHA: スキップ
    end
    alt 未公開バージョン
        GHA->>OVSX: ovsx publish --trusted-publishing <vsix>
    else 公開済み
        GHA->>GHA: スキップ
    end
    alt v<version> リリース未作成
        GHA->>Rel: gh release create v<version> <vsix> --generate-notes
    else 既存
        GHA->>GHA: スキップ
    end
```

---

## 5. 正常系・例外ハンドリング方針

- **正常系フロー**:
  - 1 行を `[ラベル部] [命令コード部] [オペランド部] [;注釈部]` に分解し、スペース／タブ混在を解消して設定列位置（既定: ラベル `0`, 命令コード `8`, オペランド `16`, 注釈 `32`）へ揃えます。
  - オペランドなし命令（`RET`, `NOP`, `END`, `RPUSH`, `RPOP`）の直後の `Tab` は直接注釈列（`32`）へ移動します。
  - `validator.ts` が静的検証を行い、`DiagnosticCollection` 経由で波線を表示します。`CodeActionsProvider` は診断に応じたクイックフィックスを提供します。
  - VS Code の「インデントの選択」（`insertSpaces` / `tabSize`）に連動し、初回表示時のタブインデント自動検出（幅 8）を行います。
  - COMET2 VM は `uninitializedFill` 設定（既定 `"undefined"`）に従い未初期化値を追跡しつつ、全モードでスタック底に `#====` を配置して `SP` 非依存で OS 復帰します。
  - DAP セッション（`Casl2DebugSession`）は `vscode-remote://` URI と POSIX パスを相互照合し、マクロの 1 ソース行単位ステップ・`CALL`/`RET` コールスタック・メモリ読み書きを提供します。
- **例外・境界値ハンドリング**:
  - **未閉じ文字リテラル・解釈不能行**: 例外を投げず原文を保護してスキップし、`OutputChannel` に日本語警告を記録します。
  - **設定値不正**: `normalizeAlignmentConfig` が安全な既定値へフォールバックし、日本語警告を記録します。
  - **不定値・無限ループ**: 不定アドレスへの `LD`/`ST` は警告付き続行、不定アドレス分岐・不定命令フェッチは `undefinedJump` / `undefinedInstruction` で停止、`maxSteps` 超過時は `maxSteps` で停止します。
  - **CI/CD 冪等性**: 既に公開済みのバージョンに対する `main` プッシュ（ドキュメント修正等）では、リリースジョブは公開ステップを安全にスキップします。
