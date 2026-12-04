# プロジェクトドキュメント (Project Documentation)

本ディレクトリ（`/docs`）は、`vscode-casl2` の技術仕様、アーキテクチャ、IPA CASL2 仕様整理、設計根拠、および運用ルールを一元管理する「真実の源泉（Single Source of Truth）」です。

---

## ディレクトリ構成

- **`architecture/`**: システム全体のアーキテクチャ、コンポーネント構成、処理フロー
  - [`overview.md`](./architecture/overview.md): システム概要・MVP範囲・技術スタック・構成図
  - [`system-flow.md`](./architecture/system-flow.md): Tab列揃え・ドキュメント整形の処理シーケンスおよび例外ハンドリング
- **`spec/`**: 仕様定義・参考リポジトリ選別結果
  - [`casl2-spec.md`](./spec/casl2-spec.md): IPA 基本情報技術者試験 CASL2 仕様整理と `node-casl2` 参考要素の適合検証
- **`records/`**: 変更履歴（CHANGELOG）およびアーキテクチャ決定記録（ADR）
  - [`CHANGELOG.md`](./records/CHANGELOG.md): 変更履歴と ADR 一覧
- **`rules/`**: 開発運用ルール、ブランチ・コミット規約、品質保証方針
  - [`operations.md`](./rules/operations.md): 開発・運用ルール

---

## ドキュメント運用ポリシー

1. **言語規約**:
   - `/docs` 配下のドキュメントは、原則として **日本語** で記述・メンテナンスします。
2. **コードとドキュメントの同期**:
   - 機能の追加・修正、仕様変更を行う際は、関連するドキュメントも同一の作業・コミット内で更新します。
3. **設計決定理由の記録**:
   - 「なぜそのアーキテクチャ・設計・仕様取捨選択を行ったのか」という判断根拠は、必ず `records/CHANGELOG.md` の ADR セクションに残します。
