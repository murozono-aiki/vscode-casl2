# 変更履歴・設計決定記録 (CHANGELOG & ADR)

本ドキュメントは、プロジェクトの変更履歴と、その変更に至った設計判断（Architecture Decision Records: ADR）を記録します。
フォーマットは [Keep a Changelog](https://keepachangelog.com/ja/1.0.0/) をベースに、ADR セクションを付加しています。

---

## [Unreleased]

### 変更予定 / 作業中
- 次期フェーズ（COMET2 仮想マシン実行・DAP デバッガ・Web 版 VS Code 対応）の設計検討

---

## [1.0.0] - 2026-12-04 (v1.0.0 リリース準備完了)

### 追加・変更内容
- IPA 基本情報技術者試験（FE）CASL2 仕様に基づくリアルタイム構文・ラベル・オペランド静的診断機能（`src/casl2/validator.ts`、設定 `casl2.diagnostics.enabled`）の実装
- 0オペランド命令（`RET`, `NOP`, `END`, `RPUSH`, `RPOP`）直後の `Tab` で注釈列へ直接移動するよう改善（`casl2.alignment.commentColumn` 既定値は標準8桁タブ境界に合わせて `32` を維持）
- VS Code 標準の「インデントの選択」（`editor.insertSpaces` / `editor.tabSize`）と `casl2` 列揃え・動的スニペット（`src/casl2/snippets.ts` + `CompletionItemProvider`）を統合し、拡張機能独自の重複設定（`indentStyle` / `tabSize`）を廃止
- 命令・レジスタ・定義済みラベルのホバー情報表示機能（`src/casl2/hover.ts` + `HoverProvider`、設定 `casl2.hover.enabled`）の実装
- Marketplace 向けメタデータ（`version: "1.0.0"`, `displayName: "CASL2 Language Support"`, `icon: "images/icon.png"`, `galleryBanner` ダークテーマ, `homepage`/`bugs`, ルート `CHANGELOG.md`）の整備

### 設計決定 (ADR)

#### ADR-007: VS Code 標準「インデントの選択」への統合と v1.0.0 確定
- **背景**: 拡張機能独自の `casl2.alignment.indentStyle` / `casl2.alignment.tabSize` を持つと、VS Code 右下のステータスバーにある標準「インデントの選択（スペース / タブ、タブサイズ）」と設定が二重化し、ユーザーが直感的に切り替えづらい課題があった。
- **決定**: 拡張機能固有の `indentStyle` / `tabSize` 設定項目を削除し、`src/config.ts` が `vscode.FormattingOptions` / `editor.options`（および `editor.insertSpaces` / `editor.tabSize`）を直接参照するよう統一する（`[casl2]` 既定値はスペース・幅 `8`）。これにより、整形・Tab 揃え・動的スニペットのすべてがステータスバーの「インデントの選択」1箇所で即座に切り替わる。また、編集支援機能の完成に伴いバージョンを `1.0.0` とする。
- **影響・利点**: VS Code 本来の UI・操作体系と完全に調和し、学習者にとっても設定の迷いがなくなる。

#### ADR-005: 0オペランド命令Tab挙動・リアルタイム診断とMarketplace公開準備
- **背景**: オペランドを持たない命令での不要な2回Tabの解消、および試験仕様違反（ラベル規則・`GR8`・`GR0`指標レジスタ・オペランド誤り等）の即時フィードバックが求められた。また、Marketplace公開を見据えたアイコン・メタデータ整備が必要となった。
- **決定**:
  1. `InstructionSpec.operandMode` により `none`（`RET`, `NOP`, `END`, `RPUSH`, `RPOP`）の直後は1回の `Tab` で `commentColumn` へ直接揃える（`Shift+Tab` も対称に命令末尾へ戻る）。
  2. 純粋検証モジュール `src/casl2/validator.ts` を追加し、`vscode.DiagnosticCollection` を通じて赤・黄の波線で即時警告する（実行エンジンは持たない MVP 制約を維持）。
  3. 拡張機能アイコン（`images/icon.png`）、`galleryBanner`（dark）、ルート `CHANGELOG.md`、`displayName` を整備し、バージョンは公開時まで `0.1.0` を維持する。
- **影響・利点**: CASL2 記述時のタイピング効率と試験仕様への適合精度が向上し、公開準備が整う。

#### ADR-006: `commentColumn` 既定値32復元・動的タブ対応スニペット・ホバー機能追加
- **背景**: 8桁タブストップ（`0 / 8 / 16 / 24 / 32`）との整合性から注釈列既定値を `32` に戻す判断がなされた。また、静的 `snippets/casl2.json` では VS Code がエディタの `insertSpaces: true` 設定に従って `\t` をスペースへ自動変換してしまい、`indentStyle: "tabs"` 時にもタブが入らない問題があった。さらに他言語と同様のホバー解説が求められた。
- **決定**:
  1. `DEFAULT_ALIGNMENT_CONFIG.commentColumn` および `package.json` の既定値を `32` に戻す。
  2. `package.json` の静的 `contributes.snippets` を外し、純粋モジュール `src/casl2/snippets.ts` と `CompletionItemProvider` で `indentStyle` / 列設定に応じたスニペットを動的生成するとともに、`editor.options`（`insertSpaces` / `tabSize`）を `casl2.alignment` 設定へ同期する。
  3. `src/casl2/hover.ts` と `HoverProvider` により、命令書式・フラグ変化・レジスタ制約・ラベル定義をホバー表示する（`casl2.hover.enabled` で切替可能）。
- **影響・利点**: `indentStyle: "tabs"` / `"spaces"` の双方でスニペット・フォーマット・Tab 揃えの挙動が完全に一致し、学習者がエディタ上で CASL2 仕様を即座に参照できる。

---

## [0.1.0] - 2026-12-04 (MVP 実装完了)

### 変更内容
- パブリック MIT リポジトリ（`vscode-casl2`）の初期化および `.gitignore` の設定
- プロジェクト初期ドキュメント構造（`/docs`）およびエージェント行動規範（`AGENTS.md`）の整備
- `casl2` 言語登録（`.cas`, `.casl`, `.casl2`）、`language-configuration.json`、TextMate 文法 (`syntaxes/casl2.tmLanguage.json`)、FE CASL2 スニペット (`snippets/casl2.json`) の実装
- IPA FE CASL2 準拠の純粋ドメインロジック（`src/casl2/instructions.ts`, `lineParser.ts`, `formatter.ts`, `tabAlignment.ts`）の実装
- VS Code アダプタ層（フォーマッタ、範囲フォーマッタ、`Tab` / `Shift+Tab` 列揃えコマンド、設定検証・フォールバック、日本語 `OutputChannel` 通知）の実装
- 単体テスト（28件）および VS Code Extension Host 結合テストの実装
- `README.md` の整備
- 拡張機能 Publisher ID を `riyoddoo` に設定

### 設計決定 (ADR)

#### ADR-001: ドキュメント一元管理と行動規範の導入
- **背景**: AIエージェントと開発者が仕様齟齬なく開発を進めるため、設計意図と行動ルールを明文化する必要があった。
- **決定**: `/docs` をドキュメントの真実の源泉（Single Source of Truth）とし、日本語記述・設計変更時の CHANGELOG/ADR 更新・自動テスト後の Conventional Commits 運用を `AGENTS.md` に定義した。
- **影響・利点**: コンテキスト消費を抑えながら、仕様変更に追従した一貫性のある開発が可能になる。

#### ADR-002: 純粋ドメインロジックと VS Code アダプタ層の分離（ランタイム依存ゼロ）
- **背景**: Tab 列揃えやドキュメント整形の仕様（混在空白解消、未閉じ文字リテラル保護、境界値制御）を確実にテストし、将来的なメンテナンス性を高める必要がある。
- **決定**: `src/casl2/` 配下を `vscode` API 非依存の純粋 TypeScript モジュールとして実装し、`src/extension.ts` 等を薄いアダプタ層に限定する。ランタイム `dependencies` は追加しない。
- **影響・利点**: Node.js 標準の `node:test` で単体テストを高速実行でき、VS Code API のモック負担や外部パッケージ脆弱性リスクを最小化できる。

#### ADR-003: IPA 基本情報技術者試験 CASL2 準拠と `node-casl2` 参考要素の選別
- **背景**: `node-casl2-comet2/node-casl2` は実用的な設計を備える一方、`--useGR8` など試験仕様外のオプションを含む。
- **決定**: 試験仕様の 36 命令と `GR0`〜`GR7` のみを正とし、非標準拡張は取り込まない。TextMate シンタックスハイライトは試験標準の大文字表記を対象として誤ハイライトを防ぎ、行パーサは編集・整形時の利便性のため大文字・小文字の命令入力を許容する。
- **影響・利点**: 学習者が誤った命令・レジスタ記法を覚えるリスクを防ぎつつ、入力途中のコードも安全に整形できる。

#### ADR-004: MVP スコープ境界（デバッグ機能・Web版 VS Code 除外）
- **背景**: 初期リリースで静的編集体験の完成度を優先する必要がある。
- **決定**: DAP デバッガ、COMET2 VM 実行、Web版 VS Code（`vscode.dev`）対応は初期リリースでは実装せず、後続フェーズに分離する。
- **影響・利点**: 複雑性を抑え、ハイライト・スニペット・Tab 揃え・整形の品質に集中できる。
