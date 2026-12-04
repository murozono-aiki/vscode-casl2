# Changelog

この拡張機能の主な変更履歴です。詳細な設計決定記録（ADR）や開発ドキュメントは [GitHub リポジトリ](https://github.com/murozono-aiki/vscode-casl2) の `docs/records/CHANGELOG.md` を参照してください。

## [Unreleased]

### Added
- IPA 基本情報技術者試験（FE）CASL2 仕様に基づくリアルタイム構文・ラベル・オペランド診断機能（赤・黄の波線表示、`casl2.diagnostics.enabled` で切替可能）
- 命令コード（書式・フラグ変化）・汎用レジスタ（`GR0`〜`GR7`）・定義済みラベルへのホバー情報表示（`casl2.hover.enabled` で切替可能）
- `casl2.alignment.indentStyle: "tabs"` 設定時に `start` / `sub` などのスニペットもタブ文字（`\t`）で展開される動的スニペット対応
- 拡張機能アイコン（`images/icon.png`）および Marketplace ダークテーマバナー設定

### Changed
- `casl2.alignment.commentColumn` の既定値は標準8桁タブ境界に合わせた `32` を維持
- `RET`、`NOP`、`END`、`RPUSH`、`RPOP` などオペランドを持たない命令の直後で `Tab` を押下した際、オペランド列を経由せず注釈列へ直接移動するよう改善
- 拡張機能の表示名を `CASL2 Language Support` に変更

## [0.1.0] - 2026-12-04

### Added
- CASL2 言語登録（`.cas`, `.casl`, `.casl2`）およびコメント・自動閉じ括弧設定
- IPA FE CASL2 仕様準拠の TextMate シンタックスハイライト（機械語 28 命令、擬似命令 4 命令、マクロ 4 命令、汎用レジスタ `GR0`〜`GR7`、リテラル・10進/16進/文字定数・注釈）
- 主要プログラムパターン（`start`, `sub`, `rpush`, `in`, `out`, `io`, `dc`, `dcs`, `ds`, `cmp`, `cpl`, `loop`, `call`）のコードスニペット
- `Tab` / `Shift+Tab` による列位置揃えおよびドキュメント／選択範囲フォーマッタ
