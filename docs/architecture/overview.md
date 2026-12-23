# システムアーキテクチャ概要 (Architecture Overview)

本ドキュメントでは、`vscode-casl2`（**IPA CASL2 & COMET2 Studio**）の目的、現在の機能範囲、採用技術スタック、およびモジュール構成について記述します。

---

## 1. システム目的・スコープ

- **概要**:
  - IPA 基本情報技術者試験（FE）の CASL2 / COMET2 仕様に準拠したソースコード（`.cas` / `.casl` / `.casl2`）を、デスクトップ版・Web 版（`vscode.dev`）・WSL / Remote 環境の Visual Studio Code 上で編集・診断・アセンブル・実行・デバッグするための統合拡張機能です。
- **主な利用ユーザー**:
  - 基本情報技術者試験の受験者、情報処理系・情報工学系の学生および学習者、教育・演習環境の指導者。
- **提供機能（Phase 2A〜2C・記号実行・自動リリース整備済み）**:
  - **言語登録・表示**: `casl2`（`.cas`, `.casl`, `.casl2`）およびアセンブル詳細リスト専用言語 `casl2-listing`（`.casl2lst`, `.caslst`、`casl2-listing:/` 仮想ドキュメント）の TextMate ハイライト、16 進数カラー装飾誤表示の抑止、タブインデントファイルのタブ幅 8 自動検出。
  - **編集支援・リファクタリング**: 動的スニペット（「インデントの選択」連動）、Tab / Shift+Tab 列位置揃え、補完候補確定＋自動列揃え（`casl2.acceptSuggestionAndAlign`）、ドキュメント／選択範囲フォーマッタ、リアルタイム構文・ラベル・先頭空白（`CASL2-E004`）・オペランド診断、クイックフィックス（Code Action）、文脈依存入力補完、シグネチャヘルプ、ホバー、定義へ移動、全参照検索、ドキュメントハイライト、名前変更、アウトライン、折りたたみ範囲。
  - **アセンブラ・COMET2 仮想マシン**: IPA 仕様準拠の 2 パスアセンブラ（Pass 1.5 による全 `START` 単位の開始番地解決・`DS` 行マッピング対応）、COMET2 VM、対話型シミュレータ `comet>`（`r`, `s`, `b`, `i`, `d`, `p`, `du`, `st`, `j`, `m`, `di`, `h`, `q`）、アセンブル詳細リスト整形出力。
  - **記号的不定値追跡と OS 復帰**: 純粋 TypeScript 製 ROBDD＋Known-Bits エンジン（`src/comet2/symbolic.ts`）による既定 `uninitializedFill: "undefined"` 追跡（`#----` / ニブル部分確定 `#0---`）、および全 `uninitializedFill` モード共通のスタック底 OS 復帰用特別不定値 `#====`（`SP` 非依存、`RET`/`JUMP`/`CALL`/条件分岐による OS 復帰、`#====` 同士の `XOR`/`SUBA`/`SUBL` の `0` 確定）。
  - **DAP デバッガ**: インライン Debug Adapter Protocol 実装（ブレークポイントのスナップ、1 ソース行単位マクロステップ、`CALL`/`RET` コールスタック、レジスタ／フラグ／ラベル／スタックのインスペクト・編集、ホバー／Debug Console 評価、メモリ読み書き、`IN`/`OUT` 入出力、デバッグ開始時のアセンブル詳細リスト自動表示）。
  - **クロス環境対応**: `esbuild` ブラウザバンドル（`dist/web/extension.js`）、`extensionKind: ["ui", "workspace"]`、仮想ワークスペース・Restricted Mode 対応、WSL リモート URI（`vscode-remote://...`）と POSIX パスの相互照合。
  - **CI/CD 自動リリース**: GitHub Actions（`.github/workflows/release.yml`）による `main` プッシュ時の検証・VSIX 生成、および未公開バージョンのみの VS Code Marketplace・Open VSX Registry・GitHub Releases 自動公開。
- **対象外（Non-Goals）**:
  - 試験仕様から外れる独自方言（`GR8` や実効アドレスの負値許容等）。

---

## 2. 技術スタック

| レイヤー / カテゴリ | 採用技術 | 選定理由・役割 |
|---|---|---|
| **言語・ランタイム** | TypeScript / Node.js + WebWorker (`esbuild` バンドル) | デスクトップ版 (`out/`) と Web 版 (`dist/web/extension.js`) の双方で単一コードベースを動作させるため。 |
| **拡張機能基盤** | Visual Studio Code Extension API (`^1.90.0`) | 編集支援・診断・統合ターミナル・DAP デバッガ・設定 UI を標準インターフェースに統合するため。 |
| **構文強調・補完定義** | TextMate Grammar (`tmLanguage.json`), Language Configuration, Snippets JSON | 宣言的ファイルで高速・安定したハイライトとスニペット展開を実現するため。 |
| **ランタイム外部依存** | なし（`dependencies` ゼロ） | 学習者環境・Web 環境での安全性・軽量性・保守性を確保するため。 |
| **テスト・静的解析** | Node.js `node:test`, `@vscode/test-electron` + Mocha, ESLint | 純粋ロジックの高速単体テスト、Web サンドボックス検証、実 VS Code 上での結合テストを両立するため。 |
| **パッケージング・CI/CD** | GitHub Actions, `@vscode/vsce`, `ovsx` | `main` プッシュ時に検証・VSIX 生成を行い、VS Code Marketplace・Open VSX Registry・GitHub Releases へ冪等に自動公開するため。 |

---

## 3. コンポーネント構成

```mermaid
graph TD
    Manifest["宣言的定義層<br/>package.json / language-configuration.json<br/>syntaxes/casl2.tmLanguage.json<br/>syntaxes/casl2-listing.tmLanguage.json / snippets/casl2.json"]
    VSCodeHost["VS Code ホスト (Desktop / Web / Remote)"]
    Adapter["VS Code アダプタ層<br/>src/extension.ts / src/config.ts / src/messages.ts<br/>src/comet2Terminal.ts / src/debugAdapter.ts"]
    Casl2Core["CASL2 純粋ドメイン層 (VS Code 非依存)<br/>src/casl2/* (instructions, lineParser, formatter, tabAlignment,<br/>indentation, validator, snippets, completion, signatureHelp,<br/>hover, symbols, codeActions, types)"]
    Comet2Core["COMET2 純粋ドメイン層 (VS Code 非依存)<br/>src/comet2/* (opcodes, jisx0201, assembler, disassembler,<br/>symbolic, vm, repl, debugSession, types)"]
    CICD["CI/CD リリース層<br/>.github/workflows/release.yml<br/>(VS Code Marketplace / Open VSX / GitHub Releases)"]

    VSCodeHost --> Manifest
    VSCodeHost --> Adapter
    Adapter --> Casl2Core
    Adapter --> Comet2Core
    Comet2Core --> Casl2Core
    CICD --> Manifest
```

- **宣言的定義層**: VS Code が拡張機能起動前・言語アクティブ化時に読み込む言語登録、TextMate 文法、スニペット、設定スキーマ、キーバインド。
- **VS Code アダプタ層 (`src/*.ts`)**: `vscode` API（エディタ、診断、補完、ターミナル `Pseudoterminal`、インライン DAP、仮想ドキュメント `Casl2ListingContentProvider`、設定、日本語メッセージ）との橋渡しを担当する薄い層。
- **純粋ドメインロジック層 (`src/casl2/*`, `src/comet2/*`)**: `vscode` API および Node.js 固有 API を一切参照しない純粋 TypeScript モジュール群。WebWorker 互換性を維持し、単体テストで直接検証可能とする。
- **CI/CD リリース層 (`.github/workflows/release.yml`)**: `main` プッシュを起点にテスト・ビルド・VSIX 生成を実行し、未公開バージョンのみ各レジストリおよび GitHub Releases へ公開する。
