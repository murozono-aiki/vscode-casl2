import * as fs from 'node:fs';
import * as path from 'node:path';
import Mocha from 'mocha';

export async function run(): Promise<void> {
  const mocha = new Mocha({
    ui: 'tdd',
    color: true,
    timeout: 15000,
  });

  const testsRoot = __dirname;
  const files = fs
    .readdirSync(testsRoot)
    .filter((file) => file.endsWith('.test.js'));

  for (const file of files) {
    mocha.addFile(path.resolve(testsRoot, file));
  }

  return new Promise((resolve, reject) => {
    mocha.run((failures) => {
      if (failures > 0) {
        reject(new Error(`${failures} 件の結合テストが失敗しました。`));
      } else {
        resolve();
      }
    });
  });
}
