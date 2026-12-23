# プロジェクトドキュメント (Project Documentation)

本ディレクトリ（`/docs`）は、`vscode-casl2`（**IPA CASL2 & COMET2 Studio**）の技術仕様、アーキテクチャ、IPA CASL2 仕様整理、設計根拠（ADR）、および開発・リリース運用ルールを一元管理する「真実の源泉（Single Source of Truth）」です。

---

## ディレクトリ構成

- **`architecture/`**: システム全体のアーキテクチャ、コンポーネント構成、処理・リリースフロー
  - [`overview.md`](./architecture/overview.md): システム概要・機能範囲・技術スタック・コンポーネント構成図
  - [`system-flow.md`](./architecture/system-flow.md): Tab 列揃え・ドキュメント整形・COMET2 実行／DAP デバッグ・自動リリースの各シーケンスおよび例外ハンドリング
- **`spec/`**: 仕様定義・参考実装の取捨選択
  - [`casl2-spec.md`](./spec/casl2-spec.md): IPA 基本情報技術者試験 CASL2 / COMET2 仕様整理と `node-casl2` 参考要素の適合検証
- **`records/`**: 変更履歴（CHANGELOG）およびアーキテクチャ決定記録（ADR）
  - [`CHANGELOG.md`](./records/CHANGELOG.md): SemVer 単位の変更履歴と ADR 一覧（`[Unreleased]` は使用しない）
- **`rules/`**: 開発・品質保証・ビルド・CI/CD リリース運用ルール
  - [`operations.md`](./rules/operations.md): ブランチ／コミット規約、ドキュメント同期ルール、テスト方針、VSIX ビルド、VS Code Marketplace / Open VSX 自動リリース運用

---

## ドキュメント運用ポリシー

1. **言語規約**:
   - `/docs` 配下のドキュメントは、原則として **日本語** で記述・メンテナンスします。
2. **コードとドキュメントの同期**:
   - 機能の追加・修正、仕様変更、運用変更を行う際は、関連するドキュメントも同一の作業・コミット内で更新します。
3. **設計決定理由の記録**:
   - 「なぜそのアーキテクチャ・設計・仕様取捨選択・運用方式を選んだのか」という判断根拠は、必ず `records/CHANGELOG.md` の ADR セクションに残します。
4. **ユーザー直接編集の優先 (User-First Rule)**:
   - ユーザーが直接コードや設定ファイルを編集して `/docs` と乖離が生じた場合は、明らかな誤りがある場合を除き、ユーザーの編集内容を正として `/docs` 側を追従更新します。
