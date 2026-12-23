# 開発・運用ルール (Operations & Development Rules)

本ドキュメントでは、`vscode-casl2` における開発フロー、ドキュメント運用、品質保証、ビルド成果物管理、および自動リリース運用ルールについて記述します。

---

## 1. ブランチ・コミット規約

- **主要ブランチ**:
  - `main`: 常に安定してビルド・テストが通過するリリース可能ブランチ（プッシュ時に自動リリースワークフローが起動）
  - `feature/<name>` / `fix/<name>`: 機能追加やバグ修正用ブランチ（小規模な直接整備は `main` 上で論理単位コミットも可）
- **コミット・プッシュ運用・メッセージ規約**:
  - 作業が終わったらテスト・検証に問題がないことを確認した上で、**ユーザーからの指示を待たずに**意味のある区切りごとに Conventional Commits（`feat: ...`, `fix: ...`, `docs: ...`, `refactor: ...`, `test: ...`, `chore: ...`）に基づいたコミットを自動で行い、リモートリポジトリ（`origin`）へプッシュまで自動で行います。

---

## 2. ドキュメント更新ルール

- コード変更・運用変更に伴って以下のいずれかが発生した場合、**同一の作業内で関連ドキュメントを更新**してください。
  1. システムの全体構成・処理フロー・リリースフローが変わった場合 -> `docs/architecture/`
  2. CASL2 命令定義・設定項目・整形ルールが変わった場合 -> `docs/spec/casl2-spec.md` および `README.md`
  3. 開発・テスト・ビルド・CI/CD 運用が変わった場合 -> `docs/rules/operations.md`
  4. 設計上の重要な判断やリリース内容が確定した場合 -> `docs/records/CHANGELOG.md` (ADR) およびルート `CHANGELOG.md`
- **CHANGELOG バージョニング規約**:
  - `docs/records/CHANGELOG.md` およびルート `CHANGELOG.md` には `[Unreleased]` セクションを設けず、作業・PR 単位で具体的な SemVer（`[x.y.z] - YYYY-MM-DD`）を直接記載し、`package.json` / `package-lock.json` の `version` と同期します。
- **ユーザーの手動編集に対する追従 (User-First Rule)**:
  - ユーザーが直接コードや設定ファイルを修正してドキュメントと不整合が生じた場合は、ユーザーの変更に明らかな問題（バグや構文エラー等）がある場合を除き、**ユーザーの修正内容を最新の仕様として受け入れ、ドキュメント側を追従して更新**します。

---

## 3. テスト・品質保証方針

- 実装完了後は、必ず以下の全検証を実行し、エラーがないことを確認してからコミット・プッシュしてください。
  - `npm run typecheck`（Node + Web 型チェック）
  - `npm run lint`（ESLint 静的解析）
  - `npm run compile`（デスクトップ版 `out/` + Web 版 `dist/web/extension.js` ビルド）
  - `npm test`（単体テスト・Web サンドボックス検証）
  - `npm run test:ext`（VS Code Extension Host 結合テスト、UI／拡張ホスト挙動変更時）

---

## 4. ビルド成果物の出力

「ビルドして」と依頼された場合は、コンパイルだけで終わらせず、**VSIX パッケージの生成まで**行います。

| 手順 | コマンド | 出力先 |
|---|---|---|
| 1. 依存関係の導入（初回・`package.json` 変更時） | `npm install` | `node_modules/` |
| 2. 開発用ビルド（任意の確認用） | `npm run compile` | デスクトップ版 `out/`、Web 版 `dist/web/extension.js` |
| 3. VSIX 生成（最終成果物） | `npm run package` | **リポジトリ直下** `vscode-casl2-<version>.vsix` |

- `npm run package` は `@vscode/vsce` を呼び出し、`vscode:prepublish`（`tsc` + 最小化した Web バンドル）を自動実行します。
- `out/`・`dist/`・`*.vsix`・`node_modules/` は `.gitignore` に登録済みのため、コミットされません。
- VSIX に含めるファイルは `.vscodeignore` で制御します（`.github/**`・`docs/**`・`src/**`・`AGENTS.md` 等は除外）。

---

## 5. 依存関係・脆弱性対応

- 作業時に `npm audit` を確認し、脆弱性があれば `npm audit fix` で対処します。解消できない推移的依存は `package.json` の `overrides` で修正版へ固定します（現在 `glob` / `minimatch` を固定）。
- ランタイム依存（`dependencies`）はゼロを維持し、追加するのは `devDependencies` のみとします。

---

## 6. デプロイ・自動リリース方針

- **CI/CD 自動リリース（`.github/workflows/release.yml`）**:
  - `main` ブランチへのプッシュ（および手動 `workflow_dispatch`）をトリガーに、GitHub Actions（`environment: release`、`permissions: contents: write, id-token: write`）が以下を順に実行します。
    1. `npm ci` / `npm run typecheck` / `npm run lint` / `npm test`
    2. `npm run package` による VSIX パッケージ生成
    3. **VS Code Marketplace** への公開（OIDC Trusted Publishing: `npx --no-install vsce publish --oidc --skip-duplicate --packagePath <vsix>`）
    4. **Open VSX Registry** への公開（OIDC Trusted Publishing: `npx --yes ovsx publish --trusted-publishing <vsix>`）
    5. **GitHub Releases** へのリリース作成・VSIX 添付（`gh release create v<version>`）
  - 各公開ステップは対象バージョンの存在を事前確認する**冪等設計**となっており、既に公開済みのバージョンに対するプッシュでは自動的にスキップされます。新しいバージョンを公開する際は、`package.json` / `package-lock.json` / `CHANGELOG.md` / `docs/records/CHANGELOG.md` のバージョンを上げて `main` へプッシュしてください。
- **Trusted Publishing (OIDC) の設定要件（長期 PAT シークレット不要）**:
  - `VSCE_PAT` / `OVSX_PAT` などの長期アクセストークンは不要です（残っている場合は PAT 認証が優先される恐れがあるため削除を推奨します）。
  - 代わりに、以下の 3 箇所でリポジトリ（`murozono-aiki/vscode-casl2`）・ワークフロー名（`release.yml`）・GitHub Environment 名（`release`）を一致させて紐づけます。
    1. **VS Code Marketplace**: Publisher 管理画面の `Trusted Publishing` ポリシー
    2. **Open VSX Registry**: `Settings` → `Trusted Publishers`（初回のみ PAT で最低 1 バージョン公開済みであること）
    3. **GitHub リポジトリ**: `Settings` → `Environments` で `release` 環境を作成し、`Deployment branches and tags` を `main` に制限（保護ルールは手動設定が必要）
- **エージェントによる直接公開の禁止**:
  - **ユーザーから特段の指定・指示がない限り、エージェントがローカル環境から直接 `vsce publish` や `ovsx publish` を実行しないでください**。リリースは `main` へのプッシュ経由で GitHub Actions から行うことを標準運用とします。
