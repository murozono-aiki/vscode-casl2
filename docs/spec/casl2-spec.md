# IPA 基本情報技術者試験 CASL2 仕様整理および参考実装の取捨選択

本ドキュメントでは、`vscode-casl2` が準拠する IPA 基本情報技術者試験（FE）の CASL2 仕様範囲と、参考リポジトリ `node-casl2-comet2/node-casl2`（MIT ライセンス）からの採用・不採用判断を記録します。

---

## 1. 準拠仕様（IPA 基本情報技術者試験 CASL2）

### 1.1 命令行の基本構造
- 形式: `[ラベル] <空白> 命令コード [<空白> オペランド] [<空白> ;コメント]`
- ラベル: 1〜8文字、先頭は英大文字（`A`〜`Z`）、2文字目以降は英大文字または数字（`0`〜`9`）。予約語（`GR0`〜`GR7` 等）は使用不可。
- 注釈（コメント）: `;` 以降から行末まで。
- 文字列・文字定数: 単一引用符 `'...'` で囲み、単一引用符自体を含める場合は `''` と重ねて記述する。
- リテラル: `=10進定数`、`=#16進定数`、`='文字定数'`。

### 1.2 汎用レジスタ
- `GR0`, `GR1`, `GR2`, `GR3`, `GR4`, `GR5`, `GR6`, `GR7` の8本（16ビット）。
- 指標レジスタ（インデックス修飾）として指定可能なのは `GR1`〜`GR7`（`GR0` は不可）。

### 1.3 命令体系一覧（全36命令）

#### 機械語命令（28命令）
| 分類 | 命令コード |
|---|---|
| **ロード・ストア・アドレスロード** | `LD`, `ST`, `LAD` |
| **算術演算** | `ADDA`, `SUBA`, `ADDL`, `SUBL` |
| **論理演算** | `AND`, `OR`, `XOR` |
| **比較** | `CPA`, `CPL` |
| **シフト** | `SLA`, `SRA`, `SLL`, `SRL` |
| **分岐（ジャンプ）** | `JMI`, `JNZ`, `JZE`, `JUMP`, `JPL`, `JOV` |
| **スタック操作** | `PUSH`, `POP` |
| **サブルーチン** | `CALL`, `RET` |
| **その他** | `SVC`, `NOP` |

#### アセンブラ命令 / 擬似命令（4命令）
- `START`: プログラムの先頭を定義（開始番地指定可）
- `END`: プログラムの終わりを定義
- `DS`: 指定語数の領域を確保
- `DC`: 定数をメモリに定義

#### マクロ命令（4命令）
- `IN`: 入力装置から文字データ・文字数を入力
- `OUT`: 出力装置へ文字データ・文字数を出力
- `RPUSH`: `GR1`〜`GR7` の内容を順にスタックへ格納
- `RPOP`: スタックから `GR7`〜`GR1` の順に復元

### 1.4 静的構文診断（`src/casl2/validator.ts`）の検証項目
- ラベル形式: 先頭は英大文字（`A`〜`Z`）、1〜8文字の英大文字・数字のみ、予約汎用レジスタ名（`GR0`〜`GR7`）禁止、同一プログラム単位内での重複禁止。
- `START` / `END`: `START` へのプログラム名ラベル必須、`END` へのラベル記述禁止、`START`〜`END` の対応整合性。
- ラベル省略行の先頭空白（`CASL2-E004`）: IPA CASL2 の仕様に従い、ラベルを持たない命令（`END`・`RET`・機械語命令等。`START` 行のラベル欠如は `CASL2-E013`）が 0 列目から記述されている場合はエラーとして検出し、クイックフィックスで空白補完を案内する。
- 命令コード・オペランド: 36 命令のみ許可（`JMP` 誤用時は `JUMP` を案内）、大文字表記要求、命令ごとのオペランド個数・汎用レジスタ（`GR0`〜`GR7`）・指標レジスタ（`GR1`〜`GR7` のみ、`GR0` 禁止）・定数範囲（10進定数 `-32768`〜`32767`、16進 `#0000`〜`#FFFF`、空でない文字定数）・リテラル（`=`）可否・未閉じ単一引用符の検出。

### 1.5 IDE 言語支援機能（`src/casl2/hover.ts`, `snippets.ts`, `completion.ts`, `signatureHelp.ts`, `symbols.ts`, `codeActions.ts`）
- **文脈依存補完（Completion）**: 0 列目ではスニペット、命令部では全 36 命令＋スニペット、オペランド部では命令と引数位置に応じて汎用レジスタ（`GR0`〜`GR7`、指標レジスタ `x` は `GR1`〜`GR7` のみ）および `labelScope` に適合する可視ラベルを補完。
- **シグネチャヘルプ（Signature Help）**: `Tab`・空白・`,` に連動し、`r, adr[, x]` / `r1, r2` 形式の自動判別と現在入力中パラメータの強調表示を提供。
- **ホバー・ナビゲーション・リファクタリング**: `labelScope` 連動ホバー、定義へ移動、全参照検索、ドキュメントハイライト（ラベル・レジスタ read/write 識別）、`START`〜`END` 階層アウトライン、安全な名前変更（ラベル規則・レジスタ予約語・重複検証付き）、クイックフィックス（Code Action）、折りたたみ範囲（`START`〜`END`・連続コメント）を提供。
- **動的スニペット**: VS Code 標準の「インデントの選択」（`editor.insertSpaces` / `editor.tabSize`）および列開始位置に応じて `\t` または空白を動的に生成。
- **Tab 補完確定＋自動列揃え（`casl2.acceptSuggestionAndAlign`）**: 補完候補表示中の `Tab` 押下時に、`casl2.tabAlignment.acceptSuggestionAndAlign`（既定 `true`）が有効であれば候補を確定した直後にオペランドあり命令／ラベル末尾で自動的に次の列位置へ揃え、シグネチャヘルプを表示。

### 1.6 Phase 2A アセンブラ・COMET2 仮想マシン・対話型コマンド仕様（`src/comet2/*`）
- **命令語構成**: IPA 試験仕様参考資料「1. 命令語の構成」に基づき、1語長／2語長機械語（`NOP` `00` 〜 `SVC` `F0`）を生成。`JUMP` 等の未使用 `r/r1` や `x/r2` フィールドは `0` で埋める。
- **リテラル・文字コード**: リテラルから生成される `DC` 語は `END` 直前にまとめて配置。文字定数および `IN`/`OUT`（`SVC 1`/`2`）は JIS X 0201（`0x20`〜`0x7E`, `0xA1`〜`0xDF`）を使用。
- **ラベルスコープ（`casl2.assembler.labelScope`）**: 既定値 `"global"`（ファイル全体単一名前空間）に加え、プログラム単位の `"local"`（`START`〜`END` ごとに局所名前空間を分離し、`START` ラベルのみ大域参照可）を切替可能。また Pass 1.5 により主プログラムだけでなくサブルーチンの `START <実行開始番地>` オペランドもすべて解決して `CALL` 飛び先アドレスを更新する。
- **未指定領域・レジスタ初期値（`casl2.comet2.uninitializedFill`）**: プログラム開始時の `GR0`〜`GR7`・`FR`・`DS` 領域・未使用メモリの扱いを `"undefined"`（**既定**: ROBDD＋Known-Bits 記号的不定値追跡、`#----` / ニブル部分確定 `#0---` 表示、自己 `XOR`・マスク `AND`・同アドレス読込後 `XOR` 等を厳密保証、不定フラグ分岐はユーザー選択、不定メモリアクセスは警告付き続行、不定ジャンプ／不定命令フェッチは停止）、`"zero"`（`#0000`）、`"ones"`（`#FFFF`）、`"random"`（疑似乱数 `#0000`〜`#FFFF`）、`"randomNonZero"`（コントロールされた乱数: `OF=1` 固定、`SF`/`ZF` ランダム、レジスタ・メモリは `#0000` を除いた `#0001`〜`#FFFF`）から選択可能。
- **スタック底の OS 復帰用特別不定値（`#====`）**: `casl2.comet2.uninitializedFill` の設定に関わらず、スタックの底（既定 `#FF00`）には具体的な 16 ビット番地（`#0000` や `#FFFF`）ではなく、ROBDD 変数で表現された OS 復帰専用の特別不定値 `#====`（ASCII ダンプでは `=`、DAP 変数表示では `#==== (OS復帰番地)`）を格納する。`SP` の値に依存せず、`RET`・`JUMP`・`CALL`・条件分岐（分岐成立時）のいずれかで `#====` と全 16 ビット一致する値へ遷移した場合に OS へ復帰（`halted`）し、復帰後の `PR` は `PR  #==== [ (OS) ]` と表示する（未初期化メモリの逆アセンブルは行わない）。また `#====` 同士の `XOR`・`SUBA`・`SUBL` は `#0000`（`ZF=1`）に確定し、可逆演算（`+1`→`-1` や `XOR #FFFF`×2）で元に戻れば再び OS 復帰値として扱われる一方、`+1` や `AND #00FF` 等で変質した値は通常の不定値として `undefinedJump` で停止する。
- **対話型コマンド（`comet>`）**: `r`/`run`, `s`/`step [N]`, `b`/`break`, `i`/`info`, `d`/`delete`, `p`/`print`（`FR ... <OSZ>` 表示）, `du`/`dump [ADDR [N]]`（既定行数は `casl2.comet2.dumpLines` 既定 `5` × 8 語 = 40 語、語数指定時はアドレス指定必須）, `st`/`stack [N]`, `j`/`jump`, `m`/`memory`, `di`/`disasm`, `h`/`help`, `q`/`quit`。`s`/`step` および `r`/`run` の停止時レジスタ出力では、視認性のためレジスタ表示直前に空行を挿入する。
- **アセンブル詳細リスト専用言語・16進数カラー装飾の抑止**: `[casl2]` およびアセンブル詳細リスト専用の `[casl2-listing]`（`.casl2lst` / `.caslst`、`casl2-listing:/` 仮想ドキュメント）の `configurationDefaults` で `editor.colorDecorators: false` および `editor.defaultColorDecorators: "never"` を指定し、`#0000` や `#FF00` 等に対する VS Code のカラーピッカー／色チップ表示を抑止する。リスト出力ではタブのスペース展開と長いコメントのセミコロン開始列折り返しも行う。

### 1.7 Phase 2B DAP デバッガ仕様（`src/comet2/debugSession.ts`, `src/debugAdapter.ts`）
- **起動構成 (`type: "casl2"`)**: `program`、`stopOnEntry`、`labelScope`、`uninitializedFill`、`maxSteps`、`dumpLines` をサポート（未指定時はワークスペース／ユーザー設定から補完）。エディタタイトルメニューまたは `F5` から即時起動可能。また設定 `casl2.debug.showAssembleListingOnStart`（既定 `true`）によりデバッグ開始時にアセンブル詳細リストを隣のペインへ自動表示・更新する。
- **ブレークポイント**: `AssembledProgram.executableLineToAddress`（`START`/`END`/`DS`/`DC` を除く実命令・マクロ行）を用い、コメント行や空行・擬似命令行に置かれたブレークポイントは同ファイル後続の最初の実行可能行へスナップ（後続命令がなければ未検証扱い）。`DS` 領域アドレスはブレークポイント対象から除外しつつ `addressToLine` へのみ登録し、誤突入時の例外発生行を正確に特定する。
- **実行制御・コールスタック**: `continue`、`next`（`CALL` のステップオーバー）、`stepIn`（`IN`/`OUT`/`RPUSH`/`RPOP` 等の複数ワード展開マクロは 1 ソース行単位で進める）、`stepOut`、`pause`、`terminate`、`disconnect`。`CALL` (`0x80`) と `RET` (`0x81`) をフックして再帰呼び出しを含むコールスタックを正確に管理。
- **インスペクタ・式評価・メモリ**: スコープは「レジスタ (CPU)」「ラベル / メモリ」「スタック (SP)」の 3 系統。`setVariable` によるレジスタ／フラグ／ラベル書き換え、`evaluate` によるホバー・Watch・Debug Console (`du`/`st`/`p` 等) 評価、`readMemory`/`writeMemory`（16bit ワードをビッグエンディアンバイト列として入出力）を提供。

### 1.8 Phase 2C Web 版 VS Code 対応・タブ幅 8 自動検出（`src/casl2/indentation.ts`, `tsconfig.web.json`）
- **ブラウザ／WebWorker 完全互換**: 拡張機能本体は Node.js 組み込みモジュール（`node:path` 等）・`Buffer`・`process`・`setImmediate` を一切使わず、`vscode.workspace.fs`・`TextDecoder`・RFC 4648 準拠の純粋 Base64 変換・`setTimeout` で実装。`esbuild --platform=browser` により `dist/web/extension.js` へ単一バンドル化。
- **マニフェスト互換宣言**: `package.json` に `"browser": "./dist/web/extension.js"`、`"extensionKind": ["ui", "workspace"]`、および `"capabilities": { "virtualWorkspaces": true, "untrustedWorkspaces": { "supported": true } }` を定義し、Web 版 VS Code・WSL・Remote 環境で追加インストールなしに有効化可能。DAP セッション側も `vscode-remote://...` URI と POSIX パスを相互照合する。
- **タブインデントファイルのタブ幅自動調整**: `isTabIndentedCasl2Document` により行頭・コード区切りがタブ主体のファイルを開いた初回表示時のみ `insertSpaces: false` かつ `[casl2]` 既定タブ幅（`8`）を設定し、以降のユーザーによる手動切り替えは上書きしない。

---

## 2. `node-casl2-comet2/node-casl2` からの参考要素と選別判断

`node-casl2-comet2/node-casl2`（MIT License, Author: Maxfield Walker）の公開構造・設計思想を確認し、本拡張機能では以下の方針で選別を行いました。

| 要素 / 観点 | `node-casl2` の設計 | `vscode-casl2` での扱い | 判断理由 |
|---|---|---|---|
| **言語仕様定義の語彙分類** | 機械語命令・擬似命令（`DS`/`DC`/`START`/`END`）・マクロ命令（`IN`/`OUT`/`RPUSH`/`RPOP`）の分類と診断メッセージ体系 | **採用**（`src/casl2/instructions.ts` および `DiagnosticItem` 構造） | IPA 試験仕様と一致しており、拡張性と保守性が高いため。 |
| **日本語による設定・ヘルプ説明** | CLI オプションの説明文を分かりやすい日本語で統一 | **採用**（`package.json` 設定説明、コマンド名、OutputChannel メッセージ） | 日本国内の試験・学習者向けという想定ユーザー層に合致するため。 |
| **コアロジックと UI の分離・テスト構成** | `node-casl2-core` と CLI UI (`src/ui/`) の分離、ユニットテスト配置 | **採用**（`src/casl2/*` 純粋ロジック層と `src/extension.ts` アダプタ層の分離） | VS Code API なしで高速な自動単体テストが可能になるため。 |
| **`--useGR8`（GR8 汎用レジスタ拡張）** | オプションで `GR8` を許可 | **不採用** | IPA 基本情報技術者試験の CASL2 仕様に存在せず、学習者の混乱を招くため。 |
| **`--enableLabelScope` / `--allowNegativeValueForEffectiveAddress`** | 独自アセンブラ拡張オプション | **不採用** | 試験仕様外の方言であり、本拡張機能（静的編集支援）の対象外であるため。 |
| **アセンブラ・COMET2 仮想マシン実行** | CLI によるアセンブル／バイナリ出力 | **Phase 2A〜2C で完全内蔵済み** | `vscode` 非依存の純粋 TypeScript 実装により、対話型シミュレータ・DAP デバッガ・Web 版 VS Code 対応として統合済み。 |
