import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseCasl2Line } from '../../casl2/lineParser';

describe('lineParser (命令行分解)', () => {
  it('ラベル・命令コード・オペランド・注釈を正しく分解できること', () => {
    const { tokens, diagnostic } = parseCasl2Line('MAIN\tLD   GR1,VAL\t; 値読み込み', 0);
    assert.equal(diagnostic, undefined);
    assert.equal(tokens.label, 'MAIN');
    assert.equal(tokens.opcode, 'LD');
    assert.equal(tokens.operands, 'GR1,VAL');
    assert.equal(tokens.comment, '; 値読み込み');
    assert.equal(tokens.isBlank, false);
    assert.equal(tokens.isCommentOnly, false);
  });

  it('先頭空白のあるラベルなし行を正しく分解できること', () => {
    const { tokens } = parseCasl2Line('   ADDA GR1,=10 ; 加算');
    assert.equal(tokens.label, '');
    assert.equal(tokens.opcode, 'ADDA');
    assert.equal(tokens.operands, 'GR1,=10');
    assert.equal(tokens.comment, '; 加算');
  });

  it('0列目開始でも既知命令のみの場合は命令コードとして認識すること', () => {
    const { tokens } = parseCasl2Line('RET ; 復帰');
    assert.equal(tokens.label, '');
    assert.equal(tokens.opcode, 'RET');
    assert.equal(tokens.operands, '');
    assert.equal(tokens.comment, '; 復帰');
  });

  it("文字リテラル内のセミコロンと '' エスケープを注釈と誤認しないこと", () => {
    const { tokens, diagnostic } = parseCasl2Line("MSG\tDC\t'IT''S ; OK'\t; 注釈");
    assert.equal(diagnostic, undefined);
    assert.equal(tokens.label, 'MSG');
    assert.equal(tokens.opcode, 'DC');
    assert.equal(tokens.operands, "'IT''S ; OK'");
    assert.equal(tokens.comment, '; 注釈');
  });

  it('[異常系-01] 未閉じ文字リテラルを検出しても例外を投げず安全に報告すること', () => {
    const { tokens, diagnostic } = parseCasl2Line("MSG\tDC\t'ABC", 4);
    assert.equal(tokens.hasUnclosedString, true);
    assert.ok(diagnostic);
    assert.equal(diagnostic.line, 4);
    assert.equal(diagnostic.severity, 'warning');
  });

  it('[異常系-01] 想定外の記号で始まる行を曖昧行として安全に検出すること', () => {
    const { tokens, diagnostic } = parseCasl2Line('??? INVALID', 2);
    assert.equal(tokens.isAmbiguous, true);
    assert.ok(diagnostic);
    assert.equal(diagnostic.line, 2);
  });

  it('[境界値-01] 空行・注釈のみ行・長大ラベル行を破綻なく処理できること', () => {
    const blank = parseCasl2Line('   \t  ');
    assert.equal(blank.tokens.isBlank, true);

    const commentOnly = parseCasl2Line('  ; コメントのみ');
    assert.equal(commentOnly.tokens.isCommentOnly, true);
    assert.equal(commentOnly.tokens.leadingWhitespace, '  ');
    assert.equal(commentOnly.tokens.comment, '; コメントのみ');

    const longLabel = parseCasl2Line('VERYLONGLABEL1234567890 NOP');
    assert.equal(longLabel.tokens.label, 'VERYLONGLABEL1234567890');
    assert.equal(longLabel.tokens.opcode, 'NOP');
  });
});
