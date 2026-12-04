/**
 * ユーザー向け表示・出力チャネル用メッセージ定義（将来の多言語化に向けて集約）
 */
export const MESSAGES = {
  outputChannelName: 'CASL2',
  diagnosticSource: 'CASL2',
  noActiveCasl2Editor: 'CASL2 ファイルが開かれていないため、操作を実行できません。',
  formatError: (detail: string) => `整形処理中にエラーが発生しました: ${detail}`,
  tabAlignError: (detail: string) => `Tab 列揃え処理中にエラーが発生しました: ${detail}`,
  assembleFailed: (count: number) =>
    `アセンブルエラーが ${count} 件あります。出力パネル（CASL2）または波線箇所を確認してください。`,
  diagnosticLogPrefix: (fileName: string) => `[${fileName}]`,
} as const;
