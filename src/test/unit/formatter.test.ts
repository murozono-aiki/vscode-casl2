import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ALIGNMENT_CONFIG,
  formatCasl2Text,
  normalizeAlignmentConfig,
} from '../../casl2/formatter';

describe('formatter (ドキュメント整形・例外・境界値)', () => {
  it('[正常系-03] スペースとタブが混在した CASL2 コードを整列し、リテラル内空白や注釈を保持すること', () => {
    const input = [
      'MAIN\tSTART\t\t; 開始',
      '   LD\t  GR1,VAL\t; ロード',
      "MSG\tDC   'A   B ; C'\t; リテラル保護",
      '\tRET',
      'VAL\tDC\t10',
      '\tEND',
    ].join('\n');

    const res = formatCasl2Text(input);
    assert.equal(res.diagnostics.length, 0);
    assert.deepEqual(res.formattedLines, [
      'MAIN    START                   ; 開始',
      '        LD      GR1,VAL         ; ロード',
      "MSG     DC      'A   B ; C'     ; リテラル保護",
      '        RET',
      'VAL     DC      10',
      '        END',
    ]);
  });

  it('tabs モードでタブ文字を優先して列位置を揃えられること', () => {
    const input = 'MAIN   LD  GR1,GR2 ; copy';
    const res = formatCasl2Text(input, { indentStyle: 'tabs', tabSize: 8 });
    assert.equal(res.formattedText, 'MAIN\tLD\tGR1,GR2\t\t; copy');
  });

  it('CRLF 改行コードと選択範囲部分整形を正しく保持すること', () => {
    const input = 'MAIN\tSTART\r\n   LD\tGR1,GR2\r\n\tRET\r\n\tEND';
    const res = formatCasl2Text(input, undefined, 1, 1);
    assert.equal(res.formattedText, 'MAIN\tSTART\r\n        LD      GR1,GR2\r\n\tRET\r\n\tEND');
    assert.deepEqual(res.changedLineNumbers, [1]);
  });

  it('[異常系-01] 未閉じ文字リテラルや不正記号行でも例外を投げず原文を保護してスキップすること', () => {
    const input = [
      'MAIN\tSTART',
      "BROKEN\tDC\t'ABC",
      '@@@ BADLINE',
      '\tRET',
    ].join('\n');

    const res = formatCasl2Text(input);
    assert.deepEqual(res.skippedLineNumbers, [1, 2]);
    assert.equal(res.diagnostics.length, 2);
    assert.equal(res.formattedLines[1], "BROKEN\tDC\t'ABC");
    assert.equal(res.formattedLines[2], '@@@ BADLINE');
    assert.equal(res.formattedLines[0], 'MAIN    START');
    assert.equal(res.formattedLines[3], '        RET');
  });

  it('[異常系-02] 負数・0・列順逆転・不正種別などの設定値をデフォルトへフォールバックすること', () => {
    const { config, warnings } = normalizeAlignmentConfig({
      labelColumn: -1,
      opcodeColumn: 0,
      operandColumn: 4,
      commentColumn: 2, // operandColumn より小さい逆転値
      minSeparatorSpaces: 0,
      tabSize: -8,
      indentStyle: 'invalid_style',
    });

    assert.deepEqual(config, DEFAULT_ALIGNMENT_CONFIG);
    assert.ok(warnings.length >= 4);
  });

  it('[境界値-01] 空ファイル・改行のみ・注釈のみ・長大ラベル行で破綻しないこと', () => {
    const emptyRes = formatCasl2Text('');
    assert.equal(emptyRes.formattedText, '');

    const newlinesRes = formatCasl2Text('\n  \n;\n  ; indented comment');
    assert.deepEqual(newlinesRes.formattedLines, ['', '', ';', '  ; indented comment']);

    const longLabelRes = formatCasl2Text('LONGLABEL123 LD GR1,VAL ; note');
    assert.equal(longLabelRes.formattedText, 'LONGLABEL123 LD GR1,VAL         ; note');
  });

  it('数千行規模のファイルでも高速に整形が完了すること', () => {
    const lines = ['MAIN\tSTART'];
    for (let i = 0; i < 3000; i += 1) {
      lines.push(`\tLD\tGR1,VAL\t; line ${i}`);
    }
    lines.push('\tEND');
    const source = lines.join('\n');

    const start = performance.now();
    const res = formatCasl2Text(source);
    const elapsedMs = performance.now() - start;

    assert.equal(res.formattedLines.length, 3002);
    assert.ok(elapsedMs < 500, `Expected < 500ms, got ${elapsedMs.toFixed(1)}ms`);
  });
});
