import * as path from 'node:path';
import { runTests } from '@vscode/test-electron';

async function main(): Promise<void> {
  try {
    // 親プロセスが Electron (VS Code 等) の場合に引き継がれる環境変数を削除し、テストホスト起動失敗を防ぐ
    delete process.env.ELECTRON_RUN_AS_NODE;

    const extensionDevelopmentPath = path.resolve(__dirname, '../../../');
    const extensionTestsPath = path.resolve(__dirname, './index');

    await runTests({
      extensionDevelopmentPath,
      extensionTestsPath,
      launchArgs: ['--disable-extensions', '--disable-workspace-trust'],
    });
  } catch (err) {
    console.error('VS Code 結合テストの起動に失敗しました:', err);
    process.exit(1);
  }
}

void main();
