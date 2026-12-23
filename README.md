# vscode-casl2 (IPA CASL2 & COMET2 Studio)

IPA 基本情報技術者試験（FE）の **CASL2** 仕様に準拠した Visual Studio Code 拡張機能です。  
`.cas` / `.casl` / `.casl2` ファイルに対して、シンタックスハイライト、定型スニペット、Tab / Shift+Tab による列位置揃え、ドキュメント／選択範囲の整形、およびリアルタイム構文診断（赤・黄の波線警告）を提供します。

---

## 主な機能

1. **言語登録・言語構成 (`casl2`)**
   - 対象拡張子: `.cas`, `.casl`, `.casl2`
   - 行コメント記号 `;` の登録（コメント切替ショートカット対応）
   - 単一引用符 `'` の自動閉じおよび単語境界定義
2. **シンタックスハイライト**
   - 機械語命令（28命令）、アセンブラ命令／擬似命令（`START`, `END`, `DS`, `DC`）、マクロ命令（`IN`, `OUT`, `RPUSH`, `RPOP`）の強調表示
   - 汎用レジスタ（`GR0`〜`GR7`）、10進／16進（`#`）・文字（`'...'`）定数、リテラル接頭辞 `=`、ラベル、注釈（`;`）の識別（`#0000` や `#FF00` 等の 16 進数に対する VS Code カラー装飾は `[casl2]` 既定設定で自動抑止）
   - 閉じられていない文字列リテラル（例: `'ABC`）の警告ハイライト
3. **コードスニペット（VS Code「インデントの選択」連動）**
   - `start`（`START`〜`RET`〜`END`）、`sub`（`RPUSH`/`RPOP` 付きサブルーチン）、`rpush`、`in`、`out`、`io`、`dc`、`dcs`、`ds`、`cmp`、`cpl`、`loop`、`call`
   - VS Code ステータスバー右下の「インデントの選択」（スペース／タブ、タブサイズ）に応じて、タブ文字（`\t`）またはスペースで列位置を揃えて展開します
4. **Tab / Shift+Tab による列位置揃え**
   - ラベル部・命令コード部・オペランド部・注釈部の列開始位置へ `Tab` / `Shift+Tab` で移動・整列
   - 補完候補表示中に `Tab` を押した場合は、オペランドを持つ命令コードやラベルの確定直後に自動で次の列位置へ移動してシグネチャヘルプを表示（`casl2.tabAlignment.acceptSuggestionAndAlign`、既定 `true`）
   - スニペット展開中・複数行選択時は VS Code 標準の動作を優先
5. **ドキュメント／選択範囲の整形（フォーマット）**
   - スペースとタブが混在した行を設定ルールに従って整列
   - 文字列リテラル（`'...'`、`''` エスケープを含む）や注釈（`;` 以降）の内容は改変せずに保護
   - 未閉じ文字リテラルなど解釈不能な行は破壊せずスキップし、出力チャネル `CASL2` に警告を記録
6. **リアルタイム構文・仕様診断（赤・黄の波線表示）とクイックフィックス（Code Action）**
   - ラベル規則（先頭英大文字、1〜8文字の英大文字・数字、予約語 `GR0`〜`GR7` 禁止、重複定義、`START`/`END` ラベル規則）およびラベル省略時の行頭空白必須規則（`CASL2-E004`）を検証
   - 未定義命令（`JMP` の誤用時は `JUMP` を案内）、小文字命令・レジスタ、`GR8` 使用、`GR0` の指標レジスタ指定、オペランド数・定数・リテラル形式、`START`/`END` 対応関係をリアルタイムで診断し波線表示（`casl2.diagnostics.enabled` で切替可能）
   - 先頭空白挿入、`JMP`→`JUMP`、小文字→大文字、16進数正規化、`PUSH 0,GRn` 修正、閉じ引用符補完、末尾 `END` 追加などのクイックフィックス（`Ctrl+.`）に対応
7. **文脈依存入力補完（Completion）・シグネチャヘルプ（Signature Help）**
   - 行頭ではスニペット、命令部では全36命令＋スニペット、オペランド部では命令と引数位置に応じて汎用レジスタ（`GR0`〜`GR7`、指標レジスタは `GR0` 除外）や可視ラベルを自動補完します
   - `Tab` / 空白 / `,` の入力時に書式・引数説明をポップアップ表示し、`r, adr[, x]` 形式と `r1, r2` 形式を自動判別します
8. **ホバー・定義へ移動・すべての参照の検索・ハイライト・名前変更・シンボル一覧・折りたたみ**
   - 命令コード（36命令）・汎用レジスタ（`GR0`〜`GR7`）・定義済みラベルへのホバー表示（`casl2.hover.enabled`・`labelScope` 対応）
   - 定義へ移動（Go to Definition）、すべての参照の検索（Find All References）、ドキュメント内の強調表示（Document Highlight: ラベル／レジスタの read/write 識別）、シンボル一覧・アウトライン（`START`〜`END` 階層）、安全な名前変更（Rename: 仕様・重複チェック付き）、および `START`〜`END` / 連続コメントの折りたたみに対応しています
9. **CASL2 アセンブラ・COMET2 仮想マシン実行・対話型シミュレータ (`comet>`)**
   - IPA 仕様に準拠した 2 パスアセンブラと COMET2 VM を内蔵し、VS Code 統合ターミナル上で `IN` / `OUT` 入出力を含む実行・対話型シミュレータ（`r`, `s`, `b`, `i`, `d`, `p`, `du [ADDR [N]]`, `st [N]`, `j`, `m`, `di`, `h`, `q`）、`FR ... <OSZ>` ビット位置表示、および専用言語 `casl2-listing`（`.casl2lst`・タブ展開・長文コメント折り返し・カラー装飾抑止対応）によるアセンブル詳細リスト表示に対応しています
   - 既定の未初期化メモリ／レジスタ扱い（`"undefined"`）では ROBDD＋Known-Bits 記号実行により未定値を `#----` / `---`（確定ニブルは `#0---` 等）で表示しつつ、`XOR GR1,GR1` や `AND #FF00`＋`AND #00FF`、同アドレス読込後の `XOR` 等で確実に値が確定する挙動を保証します（不定フラグ分岐時は続行/停止を選択可能）
   - スタックの底（既定 `#FF00`）には `uninitializedFill` 設定によらず OS 復帰用の特別な不定値 `#====` を配置し、`SP` の位置に関わらず `RET` / `JUMP` / `CALL` / 条件分岐で `#====` へ遷移すると OS へ復帰（`PR  #==== [ (OS) ]`）します（`#====` 同士の `XOR` 等による `0` 確定も全モードで維持）
10. **VS Code DAP デバッガ統合（COMET2 Debugger）**
   - エディタ左端のブレークポイント設定（非命令・コメント行から次命令行への自動スナップ対応）、F5 / `CASL2: COMET2 でデバッグ` による起動、デバッグ開始時のアセンブル詳細リスト自動表示（`casl2.debug.showAssembleListingOnStart`）、ステップ実行（ステップイン・ステップオーバー・ステップアウト・続行・停止）、`CALL`/`RET` コールスタック表示、`GR0`〜`GR7`・`PR`・`SP`・`FR <OSZ>`・ラベル・スタックのインスペクトおよび値の書き換え、ホバー評価・Debug Console（`du` / `st` / `p` 等）・メモリビューア（読み書き）、`IN` 入力プロンプト・`OUT` 出力に対応しています
11. **Web 版 VS Code（`vscode.dev`）・WSL / リモート環境対応**
   - ブラウザ／WebWorker 環境向けバンドル（`dist/web/extension.js`）と `extensionKind: ["ui", "workspace"]` を提供し、`vscode.dev` 上の仮想ファイルシステム（`vscode-vfs://` 等）や制限付きワークスペースだけでなく、WSL（`WSL: Ubuntu` 等）や Remote 環境でも追加インストール不要でそのまま編集・診断・COMET2 実行・DAP デバッグを利用できます

---

## 対応仕様と参考実装について

- **基本情報技術者試験（FE）CASL2 準拠**
  - 機械語命令 28 個、擬似命令 4 個（`START`, `END`, `DS`, `DC`）、マクロ命令 4 個（`IN`, `OUT`, `RPUSH`, `RPOP`）、汎用レジスタ `GR0`〜`GR7` のみを標準仕様として扱います。
  - 無条件分岐は `JUMP` とし、試験仕様にない `GR8` 等の独自拡張は取り込んでいません。
- **参考リポジトリ**
  - [`node-casl2-comet2/node-casl2`](https://github.com/node-casl2-comet2/node-casl2)（MIT ライセンス）の命令語彙分類・日本語設定説明・コアロジックと UI の分離思想・テスト構成を参考に設計しています。

---

## 非対応範囲（今後のフェーズ予定）

現時点では非対応としている前提事項はなく、編集支援・COMET2 実行・DAP デバッグのすべての機能がデスクトップ版・Web 版 VS Code の双方で動作します。

---

## コマンド一覧

| コマンド ID | 表示名 | 説明 |
|---|---|---|
| `casl2.formatDocument` | `CASL2: ドキュメントを整形` | 開いている CASL2 ファイル全体を整形します。 |
| `casl2.formatSelection` | `CASL2: 選択範囲を整形` | 選択中の行範囲のみを整形します。 |
| `casl2.tabAlign` | `CASL2: 次の列位置へ揃える (Tab)` | 次の列位置（命令・オペランド・注釈）へ揃えます。 |
| `casl2.shiftTabAlign` | `CASL2: 前の列位置へ戻す (Shift+Tab)` | 前の列位置へ戻します。 |
| `casl2.run` | `CASL2: COMET2 でアセンブルして実行` | 開いている CASL2 ファイルをアセンブルして COMET2 で実行します。 |
| `casl2.runInteractive` | `CASL2: 対話型 COMET2 シミュレータを起動 (comet>)` | `comet>` 対話シミュレータを起動し、`s`/`r`/`b`/`p`/`du`/`st`/`di` 等で検証できます。 |
| `casl2.debug` | `CASL2: COMET2 でデバッグ` | VS Code のデバッグ UI（DAP）でブレークポイント・ステップ実行・変数・メモリ確認を起動します。 |
| `casl2.assembleListing` | `CASL2: アセンブル詳細リストを表示` | アドレス・機械語16進ワード・定義済みシンボル一覧を表示します。 |

---

## 設定項目 (`settings.json`)

| 設定キー | 型 | 既定値 | 説明 |
|---|---|---|---|
| `casl2.alignment.labelColumn` | `integer` | `0` | ラベル部の開始列位置（0始まり） |
| `casl2.alignment.opcodeColumn` | `integer` | `8` | 命令コード部の開始列位置 |
| `casl2.alignment.operandColumn` | `integer` | `16` | オペランド部の開始列位置 |
| `casl2.alignment.commentColumn` | `integer` | `32` | 注釈部（`;`）の開始列位置 |
| `casl2.alignment.minSeparatorSpaces` | `integer` | `1` | 列位置超過時の最小区切り空白数 |
| `casl2.alignment.preserveCommentOnlyLines` | `boolean` | `true` | `;` で始まる注釈のみ行の先頭インデント保持有無 |
| `casl2.tabAlignment.enabled` | `boolean` | `true` | Tab / Shift+Tab 列揃え支援の有効／無効 |
| `casl2.tabAlignment.acceptSuggestionAndAlign` | `boolean` | `true` | 補完候補表示中の Tab 確定後にオペランドあり命令／ラベル末尾で自動列揃えを行うかどうか |
| `casl2.diagnostics.enabled` | `boolean` | `true` | IPA FE CASL2 仕様に基づくリアルタイム構文診断（波線表示）の有効／無効 |
| `casl2.hover.enabled` | `boolean` | `true` | 命令コード・レジスタ・ラベルへのホバー情報表示の有効／無効 |
| `casl2.assembler.labelScope` | `"global" \| "local"` | `"global"` | ラベル名前空間（`"global"`: ファイル全体共通 / `"local"`: `START`〜`END` 単位） |
| `casl2.comet2.uninitializedFill` | `"undefined" \| "zero" \| "ones" \| "random" \| "randomNonZero"` | `"undefined"` | 未指定レジスタ・フラグ・`DS` 領域・未使用メモリの初期値・追跡方式（記号的不定 `#----` / `0` / `FFFF` / 疑似乱数 / 非ゼロ疑似乱数＋`OF=1` 固定） |
| `casl2.comet2.maxSteps` | `integer` | `100000` | 連続実行時の無限ループ防止用最大ステップ数 |
| `casl2.comet2.dumpLines` | `integer` | `5` | `du` / `st` コマンドで語数省略時に表示する既定の行数（1行8語、5行 = 40語） |
| `casl2.debug.showAssembleListingOnStart` | `boolean` | `true` | CASL2 デバッグ開始時にアセンブル詳細リストを隣のペインへ自動表示・更新するかどうか |

> [!TIP]
> **スペース／タブおよびタブ幅の切り替え（インデントの選択）**  
> 列揃え・ドキュメント整形・スニペット展開で使用する文字種別（スペース／タブ）とタブ幅は、VS Code 右下のステータスバーにある **「インデントの選択（スペース: 8 / タブサイズ: 8）」**（`editor.insertSpaces` / `editor.tabSize`）に連動します。CASL2 ファイルの既定値は **スペース・幅 8** です。また、既にタブ文字主体で記述された CASL2 ファイルを開いた場合は初回表示時に自動で **タブ使用・タブ幅 8**（`[casl2]` の明示設定がある場合はその値）を適用し、その後のステータスバーからの手動切り替えも維持します。

> [!NOTE]
> 不正な数値（負数・0）や列順序が逆転した設定値が指定された場合、拡張機能は安全なデフォルト値へ自動的にフォールバックし、出力チャネル `CASL2` に警告を記録します。

---

## 開発・テスト

```bash
npm install
npm run typecheck   # TypeScript 型チェック
npm run lint        # ESLint 静的解析
npm test            # 純粋ロジック・文法・スニペットの単体テスト
npm run test:ext    # VS Code Extension Host 上での結合テスト
```

詳細な設計資料・仕様整理は [`docs/README.md`](./docs/README.md) を参照してください。

## ライセンス

[MIT License](./LICENSE)
