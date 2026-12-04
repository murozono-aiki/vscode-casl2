import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getCasl2Hover } from '../../casl2/hover';

const SAMPLE_DOC = [
  'MAIN    START   BEGIN',
  'BEGIN   RPUSH',
  '        LD      GR1,VAL',
  '        ADDA    GR1,=10',
  '        JUMP    DONE',
  '        PUSH    0,GR0',
  "MSG     DC      'ADDA'",
  'DONE    RPOP                    ; ADDA comment',
  '        RET',
  'VAL     DC      #00FF',
  '        END',
].join('\n');

describe('hover (命令・レジスタ・ラベルのホバー情報)', () => {
  it('機械語命令・擬似命令・マクロ命令のホバーで書式やフラグ変化を含む解説を返すこと', () => {
    const adda = getCasl2Hover(SAMPLE_DOC, 3, 9); // ADDA
    assert.ok(adda);
    assert.ok(adda.markdown.includes('**ADDA**'));
    assert.ok(adda.markdown.includes('算術加算'));
    assert.ok(adda.markdown.includes('OF・SF・ZF'));

    const jump = getCasl2Hover(SAMPLE_DOC, 4, 10); // JUMP
    assert.ok(jump);
    assert.ok(jump.markdown.includes('**JUMP**'));
    assert.ok(jump.markdown.includes('無条件分岐'));

    const rpush = getCasl2Hover(SAMPLE_DOC, 1, 10); // RPUSH
    assert.ok(rpush);
    assert.ok(rpush.markdown.includes('マクロ命令'));

    const dc = getCasl2Hover(SAMPLE_DOC, 6, 9); // DC
    assert.ok(dc);
    assert.ok(dc.markdown.includes('アセンブラ命令'));
  });

  it('汎用レジスタ GR0 と GR1〜GR7 のホバーで指標レジスタ可否などを返すこと', () => {
    const gr1 = getCasl2Hover(SAMPLE_DOC, 2, 17); // GR1
    assert.ok(gr1);
    assert.ok(gr1.markdown.includes('**GR1**'));
    assert.ok(gr1.markdown.includes('可（GR1〜GR7）'));

    const gr0 = getCasl2Hover(SAMPLE_DOC, 5, 19); // GR0
    assert.ok(gr0);
    assert.ok(gr0.markdown.includes('**GR0**'));
    assert.ok(gr0.markdown.includes('不可（GR0 は指定不可）'));
  });

  it('定義済みラベルへのホバーで定義行番号と定義内容を返すこと', () => {
    const valRef = getCasl2Hover(SAMPLE_DOC, 2, 21); // VAL in LD GR1,VAL
    assert.ok(valRef);
    assert.ok(valRef.markdown.includes('**VAL**'));
    assert.ok(valRef.markdown.includes('10行目'));
    assert.ok(valRef.markdown.includes('VAL     DC      #00FF'));
  });

  it('注釈・文字定数・16進定数・非標準識別子 (GR8)・小文字命令にはホバーを出さないこと', () => {
    assert.equal(getCasl2Hover(SAMPLE_DOC, 7, 35), null); // inside ; ADDA comment
    assert.equal(getCasl2Hover(SAMPLE_DOC, 6, 18), null); // inside 'ADDA'
    assert.equal(getCasl2Hover(SAMPLE_DOC, 9, 18), null); // inside #00FF
    assert.equal(getCasl2Hover('        LD      GR8,GR0', 0, 17), null);
    assert.equal(getCasl2Hover('        adda    GR1,GR2', 0, 9), null);
  });
});
