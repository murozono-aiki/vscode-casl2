# 変更履歴・設計決定記録 (CHANGELOG & ADR)

本ドキュメントは、プロジェクトの変更履歴と、その変更に至った設計判断（Architecture Decision Records: ADR）を記録します。
フォーマットは [Keep a Changelog](https://keepachangelog.com/ja/1.0.0/) をベースに、ADR セクションを付加しています。

---

## [1.4.2] - 2026-12-23 (Trusted Publishing OIDC 化・GitHub Environment `release` 対応)

### 追加・変更内容
- `.github/workflows/release.yml` の公開認証を長期 PAT（`VSCE_PAT` / `OVSX_PAT`）方式から **GitHub Actions OIDC による Trusted Publishing** 方式へ切り替え、`permissions` に `id-token: write`、ジョブに `environment: release` を追加
- VS Code Marketplace 公開を `npx --no-install vsce publish --oidc --skip-duplicate --packagePath <vsix>`、Open VSX Registry 公開を `npx --yes ovsx publish --trusted-publishing <vsix>` へ変更（公開済みバージョンの事前チェックによる冪等性は維持）
- `docs/rules/operations.md`・`docs/architecture/system-flow.md` を OIDC Trusted Publishing + GitHub Environment `release` 運用に合わせて更新
- バージョンを `1.4.2` へ更新（`package.json`, `package-lock.json`, `CHANGELOG.md`, `docs/records/CHANGELOG.md`）

#### ADR-022: 長期 PAT から GitHub Actions OIDC Trusted Publishing + GitHub Environment `release` へ移行
- **背景**: 長期アクセストークン（`VSCE_PAT` / `OVSX_PAT`）を GitHub Secrets に保管・ローテーションする運用は漏洩リスクと管理コストがあり、Azure DevOps 側でもグローバル PAT 廃止が進んでいる。VS Code Marketplace と Open VSX Registry の双方が GitHub Actions OIDC による Trusted Publishing に対応しているため、より安全な認証方式へ移行することとした。
- **決定**: ワークフロー（`.github/workflows/release.yml`）に `id-token: write` と `environment: release` を設定し、`vsce publish --oidc --skip-duplicate` および `ovsx publish --trusted-publishing` へ切り替える。PAT 未設定時のスキップ分岐は廃止し、両レジストリ・GitHub Environments の 3 箇所で `release` 環境を一致させる運用とする。
- **影響・利点**: 長期シークレットの保存が不要となり、短命な OIDC トークンと GitHub Environment のブランチ保護により安全に自動リリースできる。

---

## [1.4.1] - 2026-12-23 (`/setup-project-docs` 準拠のドキュメント再構築・自動リリースワークフロー導入)

### 追加・変更内容
- `/setup-project-docs` スキルの方針・テンプレートに合わせ、`AGENTS.md`・`docs/README.md`・`docs/architecture/overview.md`・`docs/architecture/system-flow.md`・`docs/rules/operations.md` を最新アーキテクチャ（Phase 2A〜2C、ROBDD 記号実行、`#====` OS 復帰、`casl2-listing`、CI/CD 自動リリース）に合わせて全面改訂
- `main` ブランチへのプッシュ（および `workflow_dispatch`）で検証・VSIX 生成を行い、未公開バージョンのみ **VS Code Marketplace**・**Open VSX Registry**・**GitHub Releases** へ冪等に公開する `.github/workflows/release.yml` を追加
- `.vscodeignore` に `.github/**` を追加し、ワークフロー定義が VSIX パッケージに同梱されないよう除外
- バージョンを `1.4.1` へ更新（`package.json`, `package-lock.json`, `CHANGELOG.md`, `docs/records/CHANGELOG.md`）

#### ADR-021: ドキュメントの `/setup-project-docs` 標準化と `main` プッシュ自動リリース（Marketplace / Open VSX / GitHub Releases）
- **背景**: 初期 MVP 時点の記述が `docs/README.md` や `docs/architecture/overview.md` に一部残存しており、現行の記号実行・DAP・Web 対応・`#====` OS 復帰仕様との整合性向上が必要だった。また、リリース作業の手動実行コストと公開漏れを防ぐため、`main` プッシュ時の自動リリース基盤が求められた。
- **決定**:
  1. `/setup-project-docs` の構造（`architecture/`, `records/`, `rules/`＋プロジェクト固有の `spec/`）と規約（日本語記述、`[Unreleased]` 不使用、SemVer 同期、User-First Rule）に沿って `AGENTS.md` と `/docs/` を再構築する。
  2. `.github/workflows/release.yml` を新設し、検証（`typecheck`/`lint`/`test`）と `npm run package` 通過後に、対象バージョンが未公開の場合のみ `vsce publish`（`VSCE_PAT`）・`ovsx publish`（`OVSX_PAT`）・`gh release create` を実行する冪等設計を採用する。シークレット未設定時はエラーとせず警告スキップする。
  3. エージェントがローカルから直接 `vsce publish` / `ovsx publish` を実行する行為は引き続き禁止し、`main` プッシュ＋CI/CD 経由のリリースへ統一する。
- **影響・利点**: ドキュメントと実装の乖離を解消し、バージョンを更新して `main` へプッシュするだけで VS Code Marketplace・Open VSX・GitHub Releases の 3 箇所へ安全に自動配信できる。

---

## [1.4.0] - 2026-12-23 (スタック底の OS 復帰用特別不定値 `#====` の導入)

### 追加・変更内容
- `src/comet2/symbolic.ts` に定数 `OS_RETURN_HEX = '===='`、`SymWord.isOsReturn`、および `BddManager.freshOsReturnWord()` / `isOsReturnBits()` / `makeWord()` を追加し、表示関数（`formatSymWordHex` / `formatSymWordSigned` / `formatSymAsciiByte`）で `#====` / `=` を出力するよう対応
- `src/comet2/vm.ts` から `OS_HALT_ADDRESS = 0xffff` を廃止し、`uninitializedFill` 設定によらずスタックの底（既定 `#FF00`）に ROBDD 管理の OS 復帰用特別不定値 `#====` を格納。`SP` 位置に依存せず `RET`・`JUMP`・`CALL`・条件分岐（成立時）で `#====` へ遷移した際に OS 復帰（`halted`、`PR  #==== [ (OS) ]` 表示）するよう変更し、`getOsReturnWord()` / `getPrWord()` を追加
- `src/comet2/debugSession.ts` の DAP 変数表示・`evaluate` で OS 復帰番地を `#==== (OS復帰番地)`、`PR` を `#==== [(OS)]` と表示するよう更新（`PR` が `#====` の場合は `memoryReference` を省略）
- バージョンを `1.4.0` へ更新（`package.json`, `package-lock.json`）、仕様書・`README.md`・単体テストを同期

#### ADR-020: スタック底の OS 復帰番地を具体番地 `#FFFF` から ROBDD 管理の特別不定値 `#====` へ置換
- **背景**: 従来はスタックの底（既定 `#FF00`）に `OS_HALT_ADDRESS = #FFFF` を配置していたため、メイン終了時の `RET` 後に `PR` が `#FFFF` へ飛び、未初期化メモリを逆アセンブル表示してしまう不自然さがあった。一方、一部参考実装のように `#0000` を置くと既定ロード番地 `#0000`（メイン開始番地）と重複して紛らわしい。また IPA 仕様上、OS 領域やスタック底の具体的な番地値は未規定である。
- **決定**: 既存の ROBDD 記号実行エンジン（`src/comet2/symbolic.ts`）を活用し、`uninitializedFill` のモードを問わずスタックの底に独立な 16 ビット ROBDD 変数による OS 復帰用特別不定値 `#====`（`isOsReturn: true`）を配置する。`BddManager` の全ワード生成経路で OS 復帰ビット列との完全一致を自動判定し、`SP` の値に関わらず `RET`・`JUMP`・`CALL`・条件分岐のいずれかで `#====` へ遷移したら OS 復帰（`halted`）させる。復帰後の `PR` は `#==== [ (OS) ]` と表示して未初期化メモリの逆アセンブルを行わず、同時に `#====` 同士の `XOR` / `SUBA` / `SUBL` が `#0000` になる数学的恒等式も全モードで維持する。
- **影響・利点**: ロード番地 `#0000` を維持したまま `#FFFF` / `#0000` との衝突と誤逆アセンブルを解消でき、学習者がスタック底を特定番地と仮定することも防げる。

---

## [1.3.1] - 2026-12-14 (VSIX 生成手順の整備・開発依存の脆弱性対応)

### 追加・変更内容
- `@vscode/vsce` を devDependencies に追加し、`npm run package` で VSIX（リポジトリ直下 `vscode-casl2-<version>.vsix`）を生成できるようにした
- `docs/rules/operations.md` に「ビルド成果物の出力」「依存関係・脆弱性対応」を追記（ビルド依頼時は VSIX 生成まで行う）
- `mocha` を 12.x へ更新し、`overrides` で `glob` / `minimatch` を修正版へ固定して `npm audit` の指摘（high 1・moderate 3・low 1）を 0 件に解消

### 設計決定 (ADR)
- **背景**: 成果物の出力手順・場所が未文書化で、開発依存に既知の脆弱性があった。
- **決定**: VSIX は追加ディレクトリを設けず直下出力（`*.vsix` は `.gitignore` 済み）。脆弱性は拡張機能本体に同梱されない devDependencies 起因だが、`overrides` で解消した。`dependencies` は空を維持。

---

## [1.3.0] - 2026-12-11 (サブルーチン `START` 解決修正・`casl2-listing` 専用言語・デバッグ時自動表示)

### 追加・変更内容
- `src/comet2/assembler.ts` に Pass 1.5 を追加し、すべての `START` 命令の実行開始番地オペランドを解決して `START` エントリーシンボルのアドレスを更新するよう修正。あわせて `DS` 領域アドレスを `addressToLine` へ登録（`initializedMask = 0`・`executableLineToAddress` 除外は維持）
- `src/comet2/debugSession.ts` の `executeOneMachineStep` における `CALL`/`RET` コールフレーム操作条件を `this.vm.status === 'running'` に厳格化し、`stepOver` / `stepOutOf` / `runUntilStop` に `this.vm.stepCount >= this.maxSteps` チェックを追加
- `syntaxes/casl2-listing.tmLanguage.json`・`package.json`・`src/extension.ts` を更新し、専用言語 `casl2-listing`（`.casl2lst`, `.caslst`）、`[casl2-listing]` のカラー装飾・自動折り返し抑止設定、仮想ドキュメントプロバイダ `Casl2ListingContentProvider`、設定 `casl2.debug.showAssembleListingOnStart`（既定 `true`）、およびデバッグ開始時の隣ペイン自動表示を追加
- `formatAssembleListing` にヘッダ行 `LINE ADDR WORDS      SOURCE`、タブからスペースへの列揃え展開、および長い `;` コメントの表示幅ベース折り返し整形を実装
- バージョンを `1.3.0` へ更新（`package.json`, `package-lock.json`）および単体・Web サンドボックス・結合テストを拡充

#### ADR-018: サブルーチン `START` 実行開始番地の全単位解決・`DS` 行マッピング・DAP ステップ保護
- **背景**: 2 パスアセンブラの Pass 1 では `START` 行のアドレスをセクション先頭 `currentAddr` としてシンボル登録し、Pass 2 では最初の `START` のみ `entryAddress` をオペランド解決していたため、`SUB START BEGIN` の直後に `DS`/`DC` を記述したサブルーチンを `CALL SUB` で呼ぶと、`undefined` 既定モードで `DS` 領域を実行して不定命令停止する不具合があった。また、`DS` アドレスが `addressToLine` に未登録だったため停止時のスタックトレースが親フレームを指して混乱を招き、さらに失敗した `CALL`/`RET` でのコールフレーム誤操作や DAP ループ側の `maxSteps` 未チェックも残っていた。
- **決定**: Pass 1 完了後の Pass 1.5 で全 `START` 単位の開始番地オペランドを解決して `unitSymbols`/`entrySymbols`/`globalSymbols`/`symbols` の該当 `SymbolEntry.address` を直接更新する。さらに `DS` の語アドレスを `addressToLine` のみに登録して例外発生行を正確に特定可能とし、`Casl2DebugSession` 側は `vm.status === 'running'` 確認と全実行ループの `maxSteps` 上限チェックを徹底する。
- **影響・利点**: 先頭に作業用 `DS`/`DC` を持つ一般的なサブルーチンでも `comet>` と DAP デバッガの双方で仕様どおり正常実行でき、不正ジャンプ時・無限ループ時の診断精度と安全性が向上した。

#### ADR-019: `casl2-listing` 専用言語・仮想ドキュメント・整形折り返し・デバッグ開始時自動表示
- **背景**: 従来の `casl2.assembleListing` は `language: 'plaintext'` の無名新規ドキュメントを開いていたため、VS Code が 16 進ワードを CSS カラーコードと誤認してカラーピッカーを表示する問題、タブ区切りソースの表示列崩れ、長いコメントの折り返し崩れ、毎回未保存タブが増える煩雑さ、およびデバッグ中の参照しづらさがあった。
- **決定**: 専用言語 `casl2-listing`（拡張子 `.casl2lst` / `.caslst`、TextMate 文法 `source.casl2-listing`、`[casl2-listing]` でのカラー装飾無効化・`wordWrap: "off"`）と読み取り専用 `TextDocumentContentProvider`（`casl2-listing:/<name>.casl2lst`）を導入し、`formatAssembleListing` でスペース基準の列展開とセミコロン開始列合わせのコメント折り返しを行う。さらに `casl2.debug.showAssembleListingOnStart`（既定 `true`）により `casl2` デバッグ開始時に `ViewColumn.Beside`（`preserveFocus: true`）で自動表示・同一タブ更新する。
- **影響・利点**: 保存確認なしで常に最新の見やすいアセンブル詳細リストを並べて参照しながらステップ実行・メモリ確認を行えるようになった。

---

## [1.2.0] - 2026-12-11 (Tab 補完確定＋列揃え・記号的不定値追跡・WSL UI ホスト対応)

### 追加・変更内容
- 補完候補表示中の `Tab` キー操作向けに `shouldAlignAfterSuggestionAccept`（`src/casl2/tabAlignment.ts`）、コマンド `casl2.acceptSuggestionAndAlign`（`src/extension.ts`）、および設定 `casl2.tabAlignment.acceptSuggestionAndAlign`（既定 `true`、`package.json`）を追加
- ROBDD＋Known-Bits 記号実行エンジン `src/comet2/symbolic.ts` を追加し、`casl2.comet2.uninitializedFill` に `"undefined"` モードを追加して既定値へ変更（`src/casl2/types.ts`, `src/comet2/types.ts`, `src/comet2/disassembler.ts`, `src/comet2/vm.ts`, `src/comet2/repl.ts`, `src/comet2Terminal.ts`, `src/comet2/debugSession.ts`, `src/debugAdapter.ts`, `src/config.ts`, `package.json`）
- `package.json` に `"extensionKind": ["ui", "workspace"]` を追加し、`normalizePathKey` / `readSourceFile` / `resolveDebugConfiguration`（`src/comet2/debugSession.ts`, `src/debugAdapter.ts`）で WSL リモート URI（`vscode-remote://...`）と POSIX パス（`/home/...`）の相互照合・解決に対応
- バージョンを `1.2.0` へ更新（`package.json`, `package-lock.json`）および単体・Web サンドボックス・結合テストを拡充（`src/test/unit/symbolic.test.ts` 等）

#### ADR-015: 入力補完候補表示中の `Tab` による候補確定＋自動列揃え（`casl2.acceptSuggestionAndAlign`）
- **背景**: 従来 `casl2.tabAlign` の `when` 句に `!suggestWidgetVisible` を設けていたため、命令語入力中に補完候補が表示された状態で `Tab` を押下すると候補の単語確定のみが行われ、オペランド列への空白挿入とシグネチャヘルプ表示が連続して実行されない課題があった。
- **決定**: `suggestWidgetVisible` が有効な状態での `Tab` 押下に専用コマンド `casl2.acceptSuggestionAndAlign` を割り当て、`acceptSelectedSuggestion` 実行後にカーソルが「オペランドを持つ命令コード末尾」または「ラベルのみ行のラベル末尾」にある場合のみ `casl2.tabAlign` を続けて実行する（0オペランド命令やオペランド内補完では誤移動しない）。設定 `casl2.tabAlignment.acceptSuggestionAndAlign`（既定 `true`）で無効化も可能とした。
- **影響・利点**: `Enter` による単純確定と `Tab` による「確定＋列移動＋シグネチャ表示」の操作を両立でき、CASL2 コーディング時の打鍵効率が大幅に向上した。

#### ADR-016: ROBDD＋Known-Bits による記号的不定値追跡（`uninitializedFill: "undefined"` の既定化）
- **背景**: 未初期化レジスタ・`FR`・`DS` 領域・未使用メモリを `0` で埋める従来の既定動作では初期化忘れバグが隠蔽されやすく、また単なる「不定フラグ」やビット独立 3 値論理だけでは `AND #FF00` → `AND #00FF` や同一アドレスから 2 レジスタへ `LD` した後の `XOR` が `0` になる事実を保証できない。
- **決定**:
  1. 外部依存ゼロの純粋 TypeScript 製 ROBDD（簡約順序付き二分決定図、`DEFAULT_MAX_BDD_NODES = 32768`、上限超過時は 3 値論理 `BDD_UNKNOWN` へフォールバック）を実装し、`casl2.comet2.uninitializedFill` の新モード `"undefined"` を既定値とする。
  2. 未初期化メモリは初回アクセス時に遅延割当を行い、4 ビットニブル単位で確定ビットが揃った桁は 16 進数で表示し、未確定桁のみ `-` とする（例: `#03FF` との `AND` 後は `#0---`）。
  3. 制御フローとメモリアクセスの安全性ポリシーとして、不定フラグでの条件分岐（`JMI`/`JNZ`/`JZE`/`JPL`/`JOV`）は警告上でユーザーに「ジャンプする / ジャンプせず続行 / 停止」を選択させ、不定アドレスへの `LD`/`ST` 等は警告付きで続行、不定アドレスへの分岐（`JUMP`/`CALL`/`RET`/ジャンプ選択時）および不定命令フェッチは即座に実行を停止する。
- **影響・利点**: 初期化忘れバグを `#----` で視覚的に気付きやすくしつつ、自己 `XOR`・マスク `AND`・同値比較等の論理的恒等式を数学的に保証できる教育・検証環境を実現した。

#### ADR-017: `extensionKind: ["ui", "workspace"]` とリモート URI 照合による WSL 対応
- **背景**: `package.json` に `"main"` があり `"extensionKind"` が未指定だったため、WSL 接続時に VS Code がリモート拡張ホスト専用と判定し「リモート拡張ホストで実行するように定義されているため無効」と警告していた。
- **決定**: 本拡張機能は既に Node.js 固有 API や外部コマンド実行に依存せず `vscode.workspace.fs` ベースで完結しているため、`"extensionKind": ["ui", "workspace"]` を明示してローカル UI 拡張機能ホストでの動作を許可し、あわせて DAP デバッグ時のリモート URI（`vscode-remote://...`）と POSIX パス（`/home/...`）の正規化照合・解決を `debugSession.ts` / `debugAdapter.ts` に実装する。
- **影響・利点**: Windows 側にインストールするだけで WSL / Remote-SSH / Dev Containers 環境でも追加インストール不要で即時利用・デバッグできるようになった。

---

## [1.1.1] - 2026-12-11 (表示視認性改善・既定ダンプ行数見直し)

### 追加・変更内容
- `[casl2]` の `configurationDefaults` に `"editor.colorDecorators": false` および `"editor.defaultColorDecorators": "never"` を追加し、CASL2 の 16 進数表記（`#0000` / `#FF00` 等）に対する VS Code のカラーデコレータ表示を抑止（`package.json`）
- 対話型 COMET2 シミュレータ `Comet2Repl` の `s` / `step` および `r` / `run`（停止時レジスタ出力あり）において、`formatRegisters()` 出力の直前に空行を挿入するよう変更（`src/comet2/repl.ts`）
- `casl2.comet2.dumpLines` の既定値（および設定フォールバック値・`Comet2VM.formatMemoryDump` 既定語数）を `16` 行（128 語）から `5` 行（40 語）へ変更（`package.json`, `src/comet2/repl.ts`, `src/comet2/vm.ts`, `src/config.ts`）
- バージョンを `1.1.1` へ更新（`package.json`, `package-lock.json`）

#### ADR-014: 16進数カラー装飾の抑止・COMET2 出力空行分離・`dumpLines` 既定値 5 行化
- **背景**:
  1. VS Code 標準のデフォルトカラーデコレータが CASL2 の `#0000`・`#FF00` 等の 16 進定数を CSS の `#RGBA` / `#RGB` カラーとして誤検出し、エディタ上に色チップが表示されてしまう問題があった。
  2. VS Code 下部の統合ターミナル上で `comet>` を実行する場合、標準ペインは表示行数が限られるため、`du` / `st` の既定 16 行（128 語）出力は上方向へ流れやすく、また `s` / `r` 実行直後のレジスタ表示ブロックが `OUT` 出力やコマンド入力行と隣接して視認しづらかった。
- **決定**:
  1. `package.json` の `contributes.configurationDefaults["[casl2]"]` に `editor.colorDecorators: false` と `editor.defaultColorDecorators: "never"` を設定し、他言語のカラーピッカー設定へ影響を与えずに CASL2 ファイルのみで 16 進カラー装飾を確実に抑止する。
  2. `Comet2Repl` の `s` / `step` および `r` / `run`（レジスタブロックを出力する停止時）で `formatRegisters()` の直前に空行（`''`）を 1 行挿入する。単独の `p` / `print` や `j` / `jump` は従来どおり余分な先頭空行を付けずコンパクトに保つ。
  3. `casl2.comet2.dumpLines` の既定値を `5` 行（40 語）へ変更し、画面下ターミナルでもヘッダや前後のレジスタ情報とあわせて一覧できる分量に最適化する。
- **影響・利点**: CASL2 コード記述時の不要なカラー表示ノイズを解消し、統合ターミナル上でのステップ実行・メモリダンプの視認性が向上した。

---

## [1.1.0] - 2026-12-04 (Phase 2A〜2C・IDE機能・表示名刷新)

### 追加・変更内容 (表示名刷新・バージョニング)
- VS Code Marketplace の `NASM Language Support` との名称類似警告を解消するため、`displayName` を `CASL2 Language Support` から `IPA CASL2 & COMET2 Studio` へ変更し、`description` を最新機能に合わせて更新、`version` を `1.1.0` へ引き上げ（`package.json`, `package-lock.json`）
- `AGENTS.md` に拡張機能変更時の SemVer バージョン更新ルールを明文化

#### ADR-013: Marketplace 表示名変更（`IPA CASL2 & COMET2 Studio`）および継続的 SemVer バージョニング運用
- **背景**: VS Code Marketplace 公開審査時に、既存の `NASM Language Support` と `displayName`（旧: `CASL2 Language Support`）が類似している旨のエラーが返却された。また Phase 2A〜2C・IDE 機能拡充を経た段階でバージョン管理ルールを明確にする必要があった。
- **決定**:
  1. 基本情報技術者試験（IPA FE）準拠の CASL2/COMET2 統合環境（編集＋シミュレータ＋DAPデバッガ＋Web版）であることを明瞭に表し、既存の `NASM Language Support` や `CASL2/COMET2` とも明確に区別できる **`IPA CASL2 & COMET2 Studio`** を新 `displayName` に採用する。
  2. `1.1.0` を正式リリース版として `CHANGELOG.md` の `[Unreleased]` を統合し、今後の拡張機能変更では必ず SemVer に基づいてバージョンを更新するルールを `AGENTS.md` に定義する。
- **影響・利点**: Marketplace 公開時の名称衝突を回避しつつ、拡張機能の提供価値を正確に伝え、リリース履歴の追跡性を向上できる。

### 追加・変更内容 (`uninitializedFill: "randomNonZero"` 追加)
- `casl2.comet2.uninitializedFill` にコントロールされた乱数モード `"randomNonZero"` を追加（`src/casl2/types.ts`, `src/comet2/vm.ts`, `src/config.ts`, `src/comet2/debugSession.ts`, `package.json`）

#### ADR-012: 未指定領域・レジスタ向けコントロールされた非ゼロ疑似乱数モード (`randomNonZero`) の導入
- **背景**: 従来の `"random"` モードでは、乱数の結果として `#0000` や `OF=0` が偶然選ばれる場合があり、「未初期化参照やオーバーフローフラグクリア漏れバグ」を確実に検出する演習用途としては不十分なケースがあった。
- **決定**: 既存の `"random"`（0〜65535 の疑似乱数）を残したまま、新たに `"randomNonZero"` を追加し、汎用レジスタ（`GR0`〜`GR7`）と未初期化メモリ・`DS` 領域の 16 ビットすべてについて `#0000` を除外（少なくとも 1 ビットが必ず `1` となる `#0001`〜`#FFFF` の疑似乱数）し、かつフラグレジスタの `OF` ビットを必ず `1`（`SF`/`ZF` はランダム）で初期化する。
- **影響・利点**: 初期化忘れ（ゼロ前提のコードやフラグ前提の分岐）による不具合を実行テストで確実に表面化できるようになった。

### 追加・変更内容 (IDE 言語支援拡充・CASL2-E004)
- ラベル省略行の先頭空白欠如エラー `CASL2-E004` の追加（`src/casl2/validator.ts`）
- 純粋シンボル・折りたたみ解析モジュール `src/casl2/symbols.ts` の実装（`labelScope` 対応の定義移動・全参照検索・read/write ハイライト・安全な名前変更・階層アウトライン・折りたたみ、および `hover.ts` の `labelScope` 連動）
- 文脈依存入力補完 `src/casl2/completion.ts`・シグネチャヘルプ `src/casl2/signatureHelp.ts`（`Tab`/空白/`,` 連動）・クイックフィックス `src/casl2/codeActions.ts` の実装と `src/extension.ts` への統合

#### ADR-011: IDE 言語支援機能拡充およびラベル省略行の先頭空白検証
- **背景**: IPA 基本情報技術者試験 CASL2 仕様ではラベルを省略した命令コードの前に空白が必須であるが、従来の `lineParser.ts` がフォーマット救済のため 0 列目の既知命令を受け入れていた関係で、`validator.ts` がエラーを出さずに通過していた。また、補完（命令・汎用レジスタ・ラベル）、シグネチャヘルプ（`Tab`/空白での表示）、定義移動・全参照検索・ハイライト・名前変更・シンボル一覧・クイックフィックス・折りたたみのフル機能が求められた。
- **決定**:
  1. `lineParser.ts` の 0 列目既知命令救済はフォーマッタ・Tab 揃えのため維持しつつ、`validator.ts` で `!tokens.label && tokens.leadingWhitespace.length === 0 && spec.mnemonic !== 'START'` を `CASL2-E004` エラーとして明示検出し、同時に先頭空白を補うクイックフィックス（`codeActions.ts`）を提供する。
  2. `src/casl2/` 配下に `vscode` 非依存の純粋モジュールとして `symbols.ts`・`completion.ts`・`signatureHelp.ts`・`codeActions.ts` を追加し、`labelScope`（`global` / `local`）の一貫性を保ったまま全機能を実装する。
  3. `handleTabCommand` でオペランド位置へ進んだ際にも `editor.action.triggerParameterHints` を呼び出し、Tab キー入力直後にシグネチャヘルプが表示されるようにする（Suggest ウィジェットを開かず後続 Tab の列揃え操作を妨げない設計）。
- **影響・利点**: `node-casl2-comet2/vscode-casl2-comet2` 同等以上の IDE 機能を Web 版 VS Code 互換・ランタイム依存ゼロで提供できるようになった。

### 追加・変更内容 (Phase 2A)
- IPA 基本情報技術者試験（FE）CASL2 / COMET2 仕様に基づく 2 パスアセンブラ（`src/comet2/assembler.ts`, `opcodes.ts`, `jisx0201.ts`）、仮想マシン（`src/comet2/vm.ts`）、逆アセンブラ（`src/comet2/disassembler.ts`）、対話型コマンド処理（`src/comet2/repl.ts`）の実装
- VS Code 統合ターミナル上で動作する `Comet2Pseudoterminal`（`casl2.run` / `casl2.runInteractive`）および詳細リスト表示（`casl2.assembleListing`）の実装
- ラベルスコープ設定（`casl2.assembler.labelScope`）、未指定初期値設定（`casl2.comet2.uninitializedFill`）、最大ステップ数設定（`casl2.comet2.maxSteps`）の追加

### 追加・変更内容 (Phase 2C およびタブインデント開時タブ幅 8 自動適用)
- タブインデント自動判定 `isTabIndentedCasl2Document`（`src/casl2/indentation.ts`）および初回表示時のタブ使用・既定タブ幅 8 適用（`resolveCasl2DefaultTabSize` in `src/config.ts`、`src/extension.ts`）の実装
- Web 版 VS Code（`vscode.dev`）向けブラウザバンドル生成（`esbuild` + `package.json#browser` + `tsconfig.web.json` + `capabilities.virtualWorkspaces` / `untrustedWorkspaces`）の実装
- ランタイムからの Node.js 固有 API 排除（`src/comet2/debugSession.ts` の純粋 Base64 / `setTimeout` 化、`src/debugAdapter.ts` / `src/extension.ts` の `node:path` / `Buffer` / `process` 除去・仮想 URI 対応）
- `src/test/unit/indentation.test.ts`・`src/test/unit/webBundle.test.ts` および VS Code 結合テスト（タブインデント自動タブ幅 8 検証）の追加

#### ADR-010: Phase 2C Web 版 VS Code ブラウザバンドルとタブ幅 8 自動適用
- **背景**: Phase 2B までで機能は揃ったものの、`dist/web/extension.js` 未対応のため `vscode.dev` 等のブラウザ環境では動作しなかった。また `[casl2]` の `editor.detectIndentation: false` と `editor.tabSize: 8` により、既存のタブインデントファイルを開いた際に `insertSpaces` が `true` のまま残る、あるいはユーザー環境の `tabSize: 4` が見える違和感があった。
- **決定**:
  1. `editor.detectIndentation: false` の利点（スペース基準ファイルでのタブ幅 8 維持・意図しない 4 桁化防止）は保持しつつ、ファイル初回表示時のみ `isTabIndentedCasl2Document` でタブ主体と判定された場合に `editor.options = { insertSpaces: false, tabSize: resolveCasl2DefaultTabSize(doc) }`（既定 8）を適用し、同一ドキュメントでの手動変更は `Set<string>` で保護して上書きしない。
  2. `esbuild` を `devDependencies` のみに追加し、`dependencies: {}` を保ったまま `src/extension.ts` を `dist/web/extension.js`（`--platform=browser`）へバンドルする。
  3. 純粋 TypeScript での Base64 変換・`TextDecoder`・`setTimeout`・URI 文字列ヘルパにより Node.js 固有 API をゼロにし、`node:vm` ブラウザサンドボックスで実起動・DAP デバッグを自動検証する。
- **影響・利点**: デスクトップ版・Web 版（`vscode.dev` / 仮想ワークスペース / Restricted Mode）の双方を単一コードベース・ランタイム依存ゼロで提供できるようになった。

### 追加・変更内容 (Phase 2B およびダンプ・FR 表示拡張)
- ダンプ設定 `casl2.comet2.dumpLines`（既定 `16` 行 = 128 語）の追加、`du [ADDR [N]]` / `st [N]` による語数指定対応、および `formatRegisters()` の `FR  000  (    0) <OSZ>` ビットラベル付与と部分行ダンプ列整列
- アセンブラ `AssembledProgram.executableLineToAddress` の追加
- ゼロ依存の純粋 TypeScript 製 DAP デバッグセッション `Casl2DebugSession`（`src/comet2/debugSession.ts`）および VS Code インラインアダプタ `Casl2DebugAdapter`（`src/debugAdapter.ts`）、デバッグ構成タイプ `casl2`・コマンド `casl2.debug` の実装

#### ADR-009: Phase 2B ゼロ依存インライン DAP デバッガおよびダンプ・FR 表示拡張
- **背景**: Phase 2A で整備した COMET2 VM・対話シミュレータに加え、VS Code 標準のデバッグ UI（ガターブレークポイント・コールスタック・変数ビュー・メモリビューア・Debug Console）を外部プロセスや `vscode-debugadapter` 等の追加ランタイム依存なしで提供する必要があった。あわせて `du`/`st` の表示量制御および `FR` ビット順序の視認性向上も求められた。
- **決定**:
  1. ランタイム依存ゼロの方針を維持するため、`vscode-debugadapter` パッケージは導入せず、`src/comet2/debugSession.ts` に純粋 TypeScript 製 DAP プロトコル処理（`Casl2DebugSession`）を実装し、`src/debugAdapter.ts` の `vscode.DebugAdapterInlineImplementation` で直列リクエストキューを介して接続する。
  2. `initialize` 応答後ではなく `handleLaunch` のアセンブル・VM 初期化完了後に `initialized` イベントを送出し、`setBreakpoints`/`configurationDone` との競合を防ぐ。`disconnect` はセッション終了（`terminated`）を発火させず `terminate` と責務を分離する。
  3. 複数ワードへ展開されるマクロ命令（`IN`, `OUT`, `RPUSH`, `RPOP`）は `stepIn` 時に 1 ソース行単位で進め、`CALL`/`RET` 命令の実行をフックして再帰呼び出しを含むコールスタックを正確に構築する。
  4. `casl2.comet2.dumpLines`（既定 16 行）を導入し、`du` は語数指定時にアドレス引数を必須とすることで曖昧性を排除する。`FR` 行末尾には `<OSZ>` を明記する。
- **影響・利点**: 外部依存ゼロかつ純粋ロジック層の `node:test` 単体検証可能性を保ったまま、VS Code 上でネイティブ相当のビジュアルデバッグ体験を実現できた。

#### ADR-008: Phase 2A 内蔵 CASL2 アセンブラ・COMET2 VM・対話型シミュレータ設計
- **背景**: 次期フェーズとして VS Code 内での CASL2 アセンブル・COMET2 実行・対話型ステップ/メモリ確認（標準的な対話コマンド体系）を実現するにあたり、外部バイナリ不要かつ試験仕様に忠実な実行エンジンが必要となった。
- **決定**:
  1. `src/comet2/` 配下に `vscode` 非依存の純粋 TypeScript アセンブラ・VM・逆アセンブラ・REPL を実装し、ランタイム依存ゼロを維持する。
  2. 機械語エンコードは IPA 仕様書参考資料「命令語の構成」に従い、未定義の `r/r1`・`x/r2` フィールドは `0` で埋める。
  3. ラベルスコープは環境差を防ぐため `"global"`（大域空間）を既定とし、プログラム単位の `"local"`（`START`〜`END` ごとに局所空間を分離）を設定で切替可能とする。
  4. 未指定レジスタ・`FR`・`DS` 領域・未使用メモリの初期値は `"zero"`（`#0000`, 既定）・`"ones"`（`#FFFF`）・`"random"` から選択可能とし、`DS` 領域もアセンブラの `initializedMask` によって初期値不定の仕様を再現する。
  5. 対話型コマンド群は `comet>` プロンプト付き `Pseudoterminal` として提供する（将来の Phase 2B で DAP デバッグ UI と連携予定）。
- **影響・利点**: 外部環境構築なしで学習・演習に十分な実行・ステップ検証環境を提供でき、将来の DAP / Web 対応にもそのまま転用できる。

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
