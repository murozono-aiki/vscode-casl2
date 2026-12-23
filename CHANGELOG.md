# Changelog

この拡張機能のリリース履歴です。詳細な設計決定記録（ADR）や開発ドキュメントは [GitHub リポジトリ](https://github.com/murozono-aiki/vscode-casl2) の `docs/records/CHANGELOG.md` を参照してください。

## [1.4.2] - 2026-12-23

### Changed
- `.github/workflows/release.yml` の VS Code Marketplace / Open VSX 公開認証を長期 PAT（`VSCE_PAT` / `OVSX_PAT`）方式から GitHub Actions OIDC の **Trusted Publishing** 方式（`environment: release`, `id-token: write`, `--oidc` / `--trusted-publishing`）へ移行
- `docs/rules/operations.md` および `docs/architecture/system-flow.md` を OIDC Trusted Publishing 運用に合わせて更新

## [1.4.1] - 2026-12-23

### Added
- `main` ブランチへのプッシュ時に検証（`typecheck` / `lint` / `test`）・VSIX ビルドを実行し、未公開バージョンのみ VS Code Marketplace・Open VSX Registry・GitHub Releases へ自動公開する GitHub Actions ワークフロー（`.github/workflows/release.yml`）を追加

### Changed
- `/setup-project-docs` 準拠で `AGENTS.md`・`docs/README.md`・`docs/architecture/overview.md`・`docs/architecture/system-flow.md`・`docs/rules/operations.md` を最新アーキテクチャおよび自動リリース運用に合わせて全面改訂
- `.vscodeignore` に `.github/**` を追加し、ワークフロー定義を VSIX 成果物から除外

## [1.4.0] - 2026-12-23

### Changed
- スタックの底（既定 `#FF00`）の OS 復帰番地を従来の `#FFFF`（`OS_HALT_ADDRESS`）から、ROBDD で追跡される OS 復帰専用の特別不定値 `#====` へ変更。`casl2.comet2.uninitializedFill` の全モードで `#====` を配置し、メイン開始番地 `#0000` との重複や `#FFFF` 未初期化メモリの誤逆アセンブルを解消
- OS 復帰判定を `SP` の値から切り離し、`RET`・`JUMP`・`CALL`・条件分岐（成立時）のいずれかで `#====` へ遷移した場合に OS 復帰（`halted`）するよう改善。復帰後の `PR` は `comet>` で `PR  #==== [ (OS) ]`、DAP で `#==== [(OS)]`、スタック上の戻り番地は `#==== (OS復帰番地)` と表示
- `#====` は 16 ビット ROBDD 変数として保持されるため、全 `uninitializedFill` モードで `#====` 同士の `XOR` / `SUBA` / `SUBL` が `#0000` に確定し、`+1`→`-1` 等の可逆演算後は再び `#====` として OS 復帰する一方、`+1` やマスク等で変質した値は `undefinedJump` で停止

## [1.3.1] - 2026-12-14

### Changed
- VSIX 生成手順（`npm run package`）を整備し、開発依存の脆弱性を解消（拡張機能の動作変更なし）

## [1.3.0] - 2026-12-11

### Fixed
- サブルーチンの `SUB START BEGIN` 形式で `START` 直後に `DS`/`DC` が配置されている場合、Pass 1.5 により全 `START` 単位の実行開始番地オペランドを解決して `SUB` エントリーアドレスを更新するよう修正し、既定 `undefined` モードの `CALL SUB` で不定命令誤停止が発生しないよう解消
- `DS` 領域のアドレスも `AssembledProgram.addressToLine` へ登録（未初期化マーク `initializedMask = 0` およびブレークポイント除外は維持）し、万一 `DS` 領域へ実行が入った際に誤って呼び出し元 `CALL` 行ではなく正確な `DS` 行をハイライトするよう改善
- DAP デバッガ（`Casl2DebugSession`）の `CALL`/`RET` コールフレーム更新で `vm.status === 'running'` を厳密に確認するとともに、`stepOver` / `stepOutOf` / `runUntilStop` の各ループに `maxSteps` 上限チェックを追加

### Added
- アセンブル詳細リスト専用言語 `casl2-listing`（`.casl2lst`, `.caslst`）、TextMate 文法（`syntaxes/casl2-listing.tmLanguage.json`）、および `[casl2-listing]` の `configurationDefaults`（`editor.colorDecorators: false`, `editor.defaultColorDecorators: "never"`, `editor.wordWrap: "off"`, `editor.tabSize: 8`, `editor.insertSpaces: true`）を追加し、16進数定数のカラー装飾誤表示と自動折り返し崩れを抑止
- 読み取り専用仮想ドキュメントプロバイダ（`casl2-listing:/<file>.casl2lst`）と設定 `casl2.debug.showAssembleListingOnStart`（既定 `true`）を追加し、`casl2` デバッグ開始時にアセンブル詳細リストを隣のペインへ自動表示・更新するよう改善

### Changed
- `formatAssembleListing` を拡張し、`LINE ADDR WORDS      SOURCE` ヘッダの付与、ソース内タブ文字のスペース列揃え展開、および長い `;` コメントをセミコロン開始列に合わせて全角・半角幅ベースで折り返す整形を追加

## [1.2.0] - 2026-12-11

### Added
- 入力補完候補表示中の `Tab` キー連携コマンド `casl2.acceptSuggestionAndAlign`（設定 `casl2.tabAlignment.acceptSuggestionAndAlign`、既定 `true`）を追加し、オペランドを持つ命令やラベルの補完確定直後に自動で次の列位置揃えを実行するよう改善
- 純粋 TypeScript 製 ROBDD＋Known-Bits 記号実行エンジン（`src/comet2/symbolic.ts`）を導入し、`casl2.comet2.uninitializedFill` に新モード `"undefined"` を追加して既定値に設定。未指定レジスタ・フラグ・`DS` 領域・未使用メモリを `#----` / `---` で不定表示しつつ、`XOR GR1,GR1`、`AND #FF00` → `AND #00FF`、同アドレス `LD` 後の `XOR` などの厳密な値確定やニブル粒度部分確定表示（例: `#0---`）、不定フラグ分岐時のユーザー選択プロンプト、不定メモリアクセス時の警告付き続行、不定アドレス分岐・不定命令フェッチ時の停止に対応
- `package.json` に `"extensionKind": ["ui", "workspace"]` を設定するとともに、DAP デバッガのリモート URI / POSIX パス照合を強化し、WSL（例: `WSL: Ubuntu-26.04`）から開いた際もリモート側へ再インストールせずローカル UI 拡張機能ホストで即座に有効化・デバッグできるよう対応

## [1.1.1] - 2026-12-11

### Changed
- 対話型 COMET2 シミュレータ (`comet>`) の `s`（ステップ実行）および `r`（連続実行の停止時）でレジスタ状態を表示する直前に空行を挿入し、`OUT` 出力やコマンドプロンプトとの視認性を向上
- `casl2.comet2.dumpLines` の既定値を `16` 行（128 語）から `5` 行（40 語）へ変更し、画面下の統合ターミナルの標準的な表示行数でも `du` / `st` 出力が収まりやすいよう調整

### Fixed
- CASL2 ファイル（`[casl2]`）において `#0000` や `#FF00` 等の 16 進数定数が VS Code の CSS カラー表現として誤認識され色見本（カラーデコレータ）が表示される問題を、`configurationDefaults`（`editor.colorDecorators: false` / `editor.defaultColorDecorators: "never"`）により抑止

## [1.1.0] - 2026-12-04

### Changed
- VS Code Marketplace 上での名称重複回避のため、`displayName` を `IPA CASL2 & COMET2 Studio` へ変更し、バージョンを `1.1.0` に更新

### Added
- Phase 2A: IPA 仕様準拠の 2 パス CASL2 アセンブラおよび COMET2 仮想マシン実行エンジンを内蔵
- VS Code 統合ターミナル上で動作する「COMET2 でアセンブルして実行」および対話型シミュレータ `comet>`（`r`, `s`, `b`, `i`, `d`, `p`, `du`, `st`, `j`, `m`, `di`, `h`, `q`）を追加
- アセンブル詳細リスト表示コマンド（`casl2.assembleListing`）を追加
- ラベルスコープ設定（`casl2.assembler.labelScope`: `"global"` 既定 / `"local"`）、未指定レジスタ・`DS` 領域初期値設定（`casl2.comet2.uninitializedFill`: `"zero"` / `"ones"` / `"random"` / `"randomNonZero"`）、最大ステップ数設定（`casl2.comet2.maxSteps`）、ダンプ行数設定（`casl2.comet2.dumpLines`: 既定 `16` 行）を追加
- `du` / `st` コマンドの語数指定拡張（`du #0010 128`, `st 64`）および `p` / `s` のフラグレジスタ表示を `FR ... <OSZ>` 形式へ拡張
- Phase 2B: VS Code インライン Debug Adapter Protocol (DAP) デバッガ（デバッグ構成タイプ `casl2`、コマンド `casl2.debug`、ブレークポイント設定・スナップ、`F5`/`next`/`stepIn`/`stepOut`/`continue`/`pause`、マクロ命令の 1 行単位ステップ、`CALL`/`RET` コールスタック、レジスタ・ラベル・スタックの参照・編集、ホバー／REPL 評価、メモリ読み書き、`IN`/`OUT` 入出力）を追加
- タブインデント主体の CASL2 ファイルを開いた際に初回表示で自動的かつ非破壊に「タブ使用・タブ幅 8（`[casl2]` 既定値）」を設定する機能を追加
- Phase 2C: Web 版 VS Code（`vscode.dev`）対応のブラウザバンドル（`dist/web/extension.js`）および `virtualWorkspaces` / `untrustedWorkspaces` 宣言を追加し、ランタイムから Node.js 固有 API 依存を完全排除
- IPA 仕様に基づくラベルなし命令の先頭空白必須チェック（`CASL2-E004`）を追加
- IDE 言語支援機能を大幅拡充：文脈依存入力補完（全36命令・汎用レジスタ・可視ラベル）、シグネチャヘルプ（`Tab`/空白/`,` 連動）、定義へ移動、すべての参照の検索、ドキュメントハイライト、安全なシンボル名前変更、シンボル一覧アウトライン（`START`〜`END` 階層）、クイックフィックス（Code Action）、折りたたみ範囲を追加

## [1.0.0] - 2026-12-04

### Added
- CASL2 言語登録（`.cas`, `.casl`, `.casl2`）およびコメント（`;`）・単一引用符自動閉じ設定
- IPA 基本情報技術者試験（FE）CASL2 仕様準拠の TextMate シンタックスハイライト（機械語 28 命令、擬似命令 4 命令、マクロ 4 命令、汎用レジスタ `GR0`〜`GR7`、リテラル・10進/16進/文字定数・注釈）
- 主要プログラムパターン（`start`, `sub`, `rpush`, `in`, `out`, `io`, `dc`, `dcs`, `ds`, `cmp`, `cpl`, `loop`, `call`）の動的スニペット
- `Tab` / `Shift+Tab` による列位置揃え（`RET` / `NOP` 等 0 オペランド命令は注釈列へ直接移動）およびドキュメント／選択範囲フォーマッタ
- VS Code 標準のステータスバー「インデントの選択」（`editor.insertSpaces` / `editor.tabSize`）に連動したスペース／タブ切り替え（整形・Tab 揃え・スニペット共通）
- IPA FE CASL2 仕様に基づくリアルタイム構文・ラベル・オペランド診断（赤・黄の波線表示、`casl2.diagnostics.enabled`）
- 命令コード（書式・フラグ変化）・汎用レジスタ（`GR0`〜`GR7`）・定義済みラベルへのホバー情報表示（`casl2.hover.enabled`）
- 拡張機能アイコン（`images/icon.png`）および Marketplace ダークテーマバナー設定
