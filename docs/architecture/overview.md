# システムアーキテクチャ概要 (Architecture Overview)

本ドキュメントでは、`vscode-casl2` の目的、MVPスコープ、採用技術スタック、およびモジュール構成について記述します。

---

## 1. システム目的・スコープ
- **概要**:
  - 基本情報技術者試験（FE）の CASL2 仕様に準拠したソースコード（`.cas` 等）を、デスクトップ版 Visual Studio Code 上で快適に記述・編集・整形するための拡張機能を提供する。
  - シンタックスハイライト、定型スニペット、Tab / Shift+Tab キーによる列揃え、ドキュメント／選択範囲フォーマッタにより、ラベル部・命令コード部・オペランド部・注釈部の視認性と入力効率を向上させる。
- **想定ユーザー**:
  - 基本情報技術者試験の受験者、情報工学系・情報処理系の学生・学習者、教育・演習環境の指導者。
- **対象範囲（MVP）**:
  - `casl2` 言語登録・言語構成（`.cas`, `.casl`, `.casl2`）およびアセンブル詳細リスト専用言語 `casl2-listing`（`.casl2lst`, `.caslst`）
  - TextMate 文法によるシンタックスハイライト
  - FE CASL2 仕様に基づく動的コードスニペット（VS Code「インデントの選択」に連動してスペース／タブ切替）
  - Tab / Shift+Tab による列位置揃えおよび整形コマンド / フォーマッタ
  - IPA FE CASL2 仕様に基づくリアルタイム構文・ラベル・先頭空白・オペランド診断（`DiagnosticCollection`）とクイックフィックス（`CodeActionProvider`）
  - 文脈依存入力補完（命令・汎用レジスタ・ラベル）、シグネチャヘルプ（`Tab`/空白/`,` 連動）、ホバー情報表示、定義へ移動、全参照検索、ハイライト、名前変更、シンボル一覧、折りたたみ範囲
  - Phase 2A: 純粋 TypeScript 製 2 パスアセンブラ・COMET2 仮想マシン・対話型シミュレータ（`comet>`）およびアセンブル詳細リスト表示
  - Phase 2B: VS Code DAP（Debug Adapter Protocol）統合（ブレークポイント、ステップ実行、コールスタック、変数／メモリビューア、Debug Console REPL）
  - Phase 2C: Web 版 VS Code（`vscode.dev` / 仮想ワークスペース・Restricted Mode）対応ブラウザバンドル（`dist/web/extension.js`）、`extensionKind: ["ui", "workspace"]` による WSL/Remote 環境でのローカル UI ホスト実行、およびタブインデントファイル開時のタブ幅 8 自動適用
  - ROBDD＋Known-Bits による記号的不定値追跡（`src/comet2/symbolic.ts`、`uninitializedFill: "undefined"` 既定）および補完確定＋自動列揃え（`casl2.acceptSuggestionAndAlign`）
  - `node-casl2-comet2/node-casl2`（MIT）の設計思想のうち試験仕様に適合する開発者体験・テスト分離パターンの取り込み
- **対象外（Non-Goals）**:
  - 試験仕様から外れる独自方言（`GR8` や実効アドレスの負値許容等）

---

## 2. 技術スタック

| レイヤー / カテゴリ | 採用技術 | 選定理由・役割 |
|---|---|---|
| **言語・ランタイム** | TypeScript / Node.js + WebWorker (`esbuild` バンドル) | デスクトップ版 VS Code (`out/`) と Web 版 VS Code (`dist/web/extension.js`) の双方で動作させるため。 |
| **拡張機能基盤** | Visual Studio Code Extension API (`^1.90.0`) | フォーマッタ・コマンド・キーバインド・設定スキーマ・OutputChannel を標準 UI に統合するため。 |
| **構文強調・補完定義** | TextMate Grammar (`tmLanguage.json`), Language Configuration, Snippets JSON | 宣言的ファイルのみで高速・安定したハイライトとスニペット展開を実現するため。 |
| **ランタイム外部依存** | なし（依存ゼロ） | 学習者環境に余計な外部依存を持ち込まず、攻撃面と保守コストを最小化するため。 |
| **テスト・静的解析** | Node.js `node:test`, `@vscode/test-electron` + Mocha, ESLint | 純粋ロジックの高速単体テストと実 VS Code 上での結合テストを両立するため。 |

---

## 3. コンポーネント構成

```mermaid
graph TD
    Manifest["拡張機能マニフェスト / 宣言的定義<br/>package.json / language-configuration.json<br/>syntaxes/casl2.tmLanguage.json / casl2-listing.tmLanguage.json / snippets/casl2.json"]
    VSCodeHost["VS Code エディタ / コマンド / 設定UI"]
    Adapter["VS Code アダプタ層<br/>src/extension.ts / src/config.ts / src/messages.ts<br/>src/comet2Terminal.ts / src/debugAdapter.ts"]
    Domain["純粋ドメインロジック層 (VS Code 非依存)<br/>src/casl2/* (整形・Tab・検証・補完・シグネチャ・シンボル・QuickFix)<br/>src/comet2/* (アセンブラ・VM・逆アセンブラ・REPL・DAPセッション)"]

    VSCodeHost --> Manifest
    VSCodeHost --> Adapter
    Adapter --> Domain
```

- **宣言的定義層**: VS Code が拡張機能起動前または言語アクティブ化時に読み込む言語定義・TextMate 文法・スニペット・設定スキーマ・キーバインド。
- **VS Code アダプタ層 (`src/extension.ts`, `src/config.ts`, `src/messages.ts`)**: `vscode` API（`TextEditor`, `TextEdit`, `OutputChannel`, `workspace.getConfiguration`）との橋渡し、日本語メッセージ管理、コンテキスト制御を担当する薄い層。
- **純粋ドメインロジック層 (`src/casl2/*`)**: `vscode` API を一切 import しない純粋関数群。FE CASL2 命令テーブル、行パーサ、整形エンジン、Tab/Shift+Tab 列位置計算、静的構文診断（`validator.ts`）、動的スニペット生成（`snippets.ts`）、文脈補完（`completion.ts`）、シグネチャヘルプ（`signatureHelp.ts`）、シンボルインデックス・定義／参照／リネーム／折りたたみ（`symbols.ts`）、クイックフィックス（`codeActions.ts`）、ホバー解説生成（`hover.ts`）を担い、単体テストで直接検証可能とする。
