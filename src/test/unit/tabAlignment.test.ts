import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeShiftTabAlign, computeTabAlign } from '../../casl2/tabAlignment';

describe('tabAlignment (Tab / Shift+Tab 列位置揃え)', () => {
  it('[正常系-02] ラベルなし行で Tab 押下時に命令コード列 (8列目) へ揃うこと', () => {
    const res = computeTabAlign('', 0);
    assert.equal(res.newLineText, '        ');
    assert.equal(res.newCursorCharacter, 8);
  });

  it('[正常系-02] 命令コード入力後の Tab でオペランド列 (16列目) へ移動・整列すること', () => {
    const res = computeTabAlign('        LD', 10);
    assert.equal(res.newLineText, '        LD      ');
    assert.equal(res.newCursorCharacter, 16);
  });

  it('[正常系-02] オペランド入力後の Tab で注釈列 (32列目) へ移動・整列すること', () => {
    const res = computeTabAlign('        LD      GR1,GR2', 23);
    assert.equal(res.newLineText, '        LD      GR1,GR2         ');
    assert.equal(res.newCursorCharacter, 32);
  });

  it('ラベル入力直後の Tab で命令コード列 (8列目) へ揃うこと', () => {
    const res = computeTabAlign('MAIN', 4);
    assert.equal(res.newLineText, 'MAIN    ');
    assert.equal(res.newCursorCharacter, 8);
  });

  it('スペースとタブが混在する行のトークン間ギャップを Tab で正規化・整列できること', () => {
    const res = computeTabAlign('MAIN\t LD GR1,GR2', 5);
    assert.equal(res.newLineText, 'MAIN    LD GR1,GR2');
    assert.equal(res.newCursorCharacter, 8);
  });

  it('tabs モード時にタブ文字で列位置を揃えること', () => {
    const res = computeTabAlign('MAIN', 4, { indentStyle: 'tabs', tabSize: 8 });
    assert.equal(res.newLineText, 'MAIN\t');
    assert.equal(res.newCursorCharacter, 5);
  });

  it('文字列リテラル内部での Tab は文脈を壊さず標準タブ幅を挿入すること', () => {
    const line = "MSG     DC      'AB'";
    const res = computeTabAlign(line, 18); // 'A|B' の位置
    assert.ok(res.newLineText.startsWith("MSG     DC      'A"));
    assert.ok(res.newLineText.endsWith("B'"));
  });

  it('Shift+Tab で前の列位置へ戻る、または過剰ギャップを縮められること', () => {
    const blank = computeShiftTabAlign('                ', 16);
    assert.equal(blank.newLineText, '        ');
    assert.equal(blank.newCursorCharacter, 8);

    const trailing = computeShiftTabAlign('        LD      ', 16);
    assert.equal(trailing.newLineText, '        LD');
    assert.equal(trailing.newCursorCharacter, 10);

    const col0 = computeShiftTabAlign('MAIN    START', 0);
    assert.equal(col0.changed, false);
    assert.equal(col0.newCursorCharacter, 0);
  });
});
