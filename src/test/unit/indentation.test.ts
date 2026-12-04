import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isTabIndentedCasl2Document } from '../../casl2/indentation';

describe('indentation (タブインデント自動判定)', () => {
  it('行頭タブ主体の CASL2 コードをタブインデントとして判定すること', () => {
    const src = [
      'MAIN\tSTART',
      '\tLAD\tGR1,0',
      '\tRET',
      '\tEND',
    ].join('\n');
    assert.equal(isTabIndentedCasl2Document(src), true);
  });

  it('全行にラベルがある場合でもコード部区切りがタブ主体なら true を返すこと', () => {
    const src = [
      'MAIN\tSTART',
      'L1\tLD\tGR1,VAL',
      'L2\tRET',
      'VAL\tDC\t10',
      'L3\tEND',
    ].join('\n');
    assert.equal(isTabIndentedCasl2Document(src), true);
  });

  it('スペースインデント主体の CASL2 コードは false を返すこと', () => {
    const src = [
      'MAIN    START',
      '        LAD     GR1,0',
      '        RET',
      '        END',
    ].join('\n');
    assert.equal(isTabIndentedCasl2Document(src), false);
  });

  it('空ファイルやコメント内・文字定数内のタブのみでは true にしないこと', () => {
    assert.equal(isTabIndentedCasl2Document(''), false);
    assert.equal(isTabIndentedCasl2Document(';\tcomment with tab\n\n; another'), false);
    const strTabSrc = [
      'MAIN    START',
      "MSG     DC      'A\tB'",
      '        RET             ;\tcomment tab',
      '        END',
    ].join('\n');
    assert.equal(isTabIndentedCasl2Document(strTabSrc), false);
  });
});
