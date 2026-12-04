# プロジェクトガイドライン (Project Guidelines)

このファイルは、AIエージェントおよび開発者がこのプロジェクトで従うべき行動規範と開発ルールを定義します。

## 1. ドキュメント管理・真実の源泉 (Single Source of Truth)
- **ドキュメント配置場所**: システム設計、アーキテクチャ、CASL2仕様整理、運用規約はすべて `/docs` 配下で一元管理します。
- **記述言語ポリシー**:
  - `/docs/` 配下の公式ドキュメント、および拡張機能のUI文字列・コマンド名・設定説明・エラー通知は **日本語** で記述します。
  - `AGENTS.md` やコミットメッセージは、既存の慣例に合わせて日本語または英語を使用します。
- **手動編集時の同期方針 (User-First Rule)**:
  - ユーザーが直接コードや設定ファイルを編集し、`/docs` の記載と乖離が生じた場合、ユーザーの編集内容に明らかな誤りや不都合がある場合を除き、**ユーザーの編集内容を正（意図的な変更）とみなし、`/docs` 側をコードに合わせて更新**してください。勝手にコードを元に戻してはいけません。

## 2. 変更履歴・バージョニング・設計決定 (CHANGELOG & ADR)
- **記録の義務化**:
  - アーキテクチャ、命令定義、整形ルール、コマンド仕様、設定スキーマなどに変更を加える場合は、必ず `/docs/records/CHANGELOG.md` を更新してください。
  - 単なる「何を変更したか」だけでなく、「なぜその変更を行ったのか（背景・設計決定理由 / ADR）」をセットで記録してください。
- **継続的バージョニング（SemVer 更新の義務化）**:
  - 拡張機能の機能追加・仕様修正・UI/マニフェスト変更を行う際は、必ずセマンティックバージョニング（`MAJOR.MINOR.PATCH`: 互換性のない変更は `MAJOR`、後方互換な機能追加は `MINOR`、バグ修正・軽微調整は `PATCH`）に従って `package.json` と `package-lock.json` の `version` を更新し、対応するバージョン見出しをルート `CHANGELOG.md` および `/docs/records/CHANGELOG.md` に記録してください。

## 3. 開発および検証コマンド
プロジェクトの開発サイクルで利用する主要コマンドです：

| コマンド | 用途 |
|---|---|
| `npm run watch` | TypeScript のウォッチビルド起動 |
| `npm run compile` | デスクトップ版 (`out/`) および Web 版 (`dist/web/extension.js`) のビルド |
| `npm run compile:web` | Web 版 VS Code 向け単一ブラウザバンドル生成 (`esbuild`) |
| `npm test` | 純粋ロジック・静的定義・Web サンドボックスの単体テスト実行 (`node --test`) |
| `npm run test:ext` | VS Code Extension Host 上での結合テスト実行 |
| `npm run lint` | ESLint による静的解析・リンター実行 |
| `npm run typecheck` | TypeScript 型チェック（Node + Web (`tsconfig.web.json`)） |
| `npm run typecheck:web` | WebWorker 環境を想定したブラウザ互換性型チェック |

## 4. Git コミット・プッシュ・デプロイ方針
- **自動コミット・プッシュ運用 (Conventional Commits)**:
  - 作業が終わったら、テストや検証に問題がないことを確認した上で、**ユーザーからの指示を待たずに**適切な作業量・意味のある区切りごとに Conventional Commits（`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:` 等）に基づいたコミットを自動で行い、リモートリポジトリが設定されている場合はプッシュ（`git push`）まで自動で行ってください。
- **本番デプロイの制限 (No Auto-Deploy)**:
  - **ユーザーから特段の指定・指示がない限り、本番環境へのデプロイ（VS Code Marketplace への公開、`vsce publish` 等のリリース操作）は自動で行わないでください**。

## 5. プロジェクト固有の制約事項 (CASL2 拡張機能ガードレール)
- **IPA 基本情報技術者試験（FE）CASL2 / COMET2 仕様への厳格な準拠**:
  - 定義する命令コード・擬似命令・マクロ命令・汎用レジスタ（`GR0`〜`GR7`）・機械語エンコードは、IPA 基本情報技術者試験 CASL2 / COMET2 仕様に準拠したもののみを対象とします（`GR8` や実効アドレスの負値許容などの独自方言は取り込みません）。
  - ラベルスコープは標準的・環境非依存な大域空間（`global`）を既定としつつ、ユーザー設定により `START`〜`END` 単位の局所空間（`local`）を選択可能とします。
- **現在の実装フェーズ（Phase 2C 完了）**:
  - 静的編集支援（v1.0.0）、Phase 2A（2 パスアセンブラ・COMET2 VM・対話型シミュレータ `comet>`）、Phase 2B（インライン DAP デバッガ）に加え、Phase 2C（Web 版 VS Code `vscode.dev` / 仮想ワークスペース・Restricted Mode 対応、`dist/web/extension.js`）を実装済みです。
- **依存関係と責務分離**:
  - ランタイム依存パッケージ（`dependencies`）はゼロを維持し、外部ネットワーク通信や任意シェルコマンド実行は行いません。
  - `src/` 全体で Node.js 固有 API（`node:path`、`Buffer`、`process`、`setImmediate` 等）を排除し、WebWorker 環境でも動作する純粋な構成を維持します。
  - `src/casl2/` および `src/comet2/` 配下の純粋ドメインロジックは `vscode` API に依存させず、テスト容易性と保守性を維持します。
  - コード変更を行う前に、関連する `/docs` 配下のドキュメントを確認し、変更後はドキュメントを同期してください。
