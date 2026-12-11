import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeShiftTabAlign,
  computeTabAlign,
  shouldAlignAfterSuggestionAccept,
} from '../../casl2/tabAlignment';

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

  it('オペランドなし命令 (RET/NOP/RPUSH/RPOP/END) の後の Tab で直接注釈列 (32列目) へ揃うこと', () => {
    for (const op of ['RET', 'NOP', 'RPUSH', 'RPOP', 'END']) {
      const line = `        ${op}`;
      const res = computeTabAlign(line, line.length);
      assert.equal(res.newCursorCharacter, 32, `${op} should align directly to col 32`);
      assert.equal(res.newLineText.length, 32);

      const back = computeShiftTabAlign(res.newLineText, res.newCursorCharacter);
      assert.equal(back.newLineText, line);
      assert.equal(back.newCursorCharacter, line.length);
    }
  });

  it('START (オペランド任意) の後の Tab はまずオペランド列 (16列目) に止まること', () => {
    const res = computeTabAlign('MAIN    START', 13);
    assert.equal(res.newLineText, 'MAIN    START   ');
    assert.equal(res.newCursorCharacter, 16);
  });

  it('tabs モード (tabSize=8 と tabSize=4) でオペランドなし命令の Tab が正しく揃うこと', () => {
    const res8 = computeTabAlign('\tRET', 4, { indentStyle: 'tabs', tabSize: 8 });
    assert.equal(res8.newLineText, '\tRET\t\t\t');

    const res4 = computeTabAlign('\t\tRET', 5, { indentStyle: 'tabs', tabSize: 4 });
    assert.equal(res4.newLineText, '\t\tRET\t\t\t\t\t\t');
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

    const fromComment = computeShiftTabAlign('        LD      GR1,GR2         ', 32);
    assert.equal(fromComment.newLineText, '        LD      GR1,GR2');
    assert.equal(fromComment.newCursorCharacter, 23);

    const col0 = computeShiftTabAlign('MAIN    START', 0);
    assert.equal(col0.changed, false);
    assert.equal(col0.newCursorCharacter, 0);
  });

  it('shouldAlignAfterSuggestionAccept がオペランドあり命令末尾とラベル末尾のみで true を返すこと', () => {
    assert.equal(shouldAlignAfterSuggestionAccept('        LD', 10), true);
    assert.equal(shouldAlignAfterSuggestionAccept('MAIN    ADDA', 12), true);
    assert.equal(shouldAlignAfterSuggestionAccept('MAIN    START', 13), true);
    assert.equal(shouldAlignAfterSuggestionAccept('MAIN', 4), true);

    assert.equal(shouldAlignAfterSuggestionAccept('        RET', 11), false);
    assert.equal(shouldAlignAfterSuggestionAccept('        NOP', 11), false);
    assert.equal(shouldAlignAfterSuggestionAccept('        END', 11), false);
    assert.equal(shouldAlignAfterSuggestionAccept('        RPUSH', 13), false);
    assert.equal(shouldAlignAfterSuggestionAccept('        RPOP', 12), false);

    assert.equal(shouldAlignAfterSuggestionAccept('        LD      GR1', 19), false);
    assert.equal(shouldAlignAfterSuggestionAccept('        LD      GR1,VAL', 23), false);
    assert.equal(shouldAlignAfterSuggestionAccept('        LD      GR1,GR2', 10), false);
    assert.equal(shouldAlignAfterSuggestionAccept(';       LD', 10), false);
  });
});
