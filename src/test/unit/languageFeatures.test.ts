import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getCasl2QuickFixes } from '../../casl2/codeActions';
import { getCasl2Completions } from '../../casl2/completion';
import { DEFAULT_ALIGNMENT_CONFIG } from '../../casl2/formatter';
import { getCasl2Hover } from '../../casl2/hover';
import { getCasl2SignatureHelp } from '../../casl2/signatureHelp';
import { analyzeCasl2Document, getCasl2FoldingRanges } from '../../casl2/symbols';
import { validateCasl2Document } from '../../casl2/validator';

const SAMPLE_MULTI_UNIT = [
  '; ヘッダコメント1',
  '; ヘッダコメント2',
  'MAIN    START   BEGIN',
  'BEGIN   LD      GR1,VAL',
  '        ADDA    GR1,GR2',
  '        ST      GR1,VAL,GR2',
  '        CALL    SUB',
  '        IN      IBUF,ILEN',
  '        RET',
  'VAL     DC      10',
  'IBUF    DS      16',
  'ILEN    DS      1',
  '        END',
  '',
  'SUB     START',
  '        LAD     GR0,1',
  'VAL     DC      99',
  '        LD      GR1,VAL',
  '        RET',
  '        END',
].join('\n');

describe('CASL2 言語機能 (シンボル・補完・シグネチャ・コードアクション・折りたたみ)', () => {
  it('analyzeCasl2Document が定義移動・全参照・ハイライト・名前変更・折りたたみ・local スコープを解決すること', () => {
    const localIdx = analyzeCasl2Document(SAMPLE_MULTI_UNIT, { labelScope: 'local' });
    assert.equal(localIdx.units.length, 2);

    // 3行目(0-based 3) の VAL は 9行目(VAL DC 10)へ解決し、17行目の SUB 内 VAL は 16行目(VAL DC 99)へ解決すること
    const mainValDef = localIdx.resolveDefinitionAt(3, 20);
    assert.equal(mainValDef?.line, 9);
    const subValDef = localIdx.resolveDefinitionAt(17, 20);
    assert.equal(subValDef?.line, 16);

    // local スコープ時のホバーも該当単位の VAL を参照すること
    const subValHover = getCasl2Hover(SAMPLE_MULTI_UNIT, 17, 20, { labelScope: 'local' });
    assert.ok(subValHover?.markdown.includes('17行目'));
    assert.ok(subValHover?.markdown.includes('99'));

    // Find All References: SUB の参照（定義 + CALL SUB）が取得できること
    const subRefs = localIdx.findReferencesAt(6, 17, true);
    assert.deepEqual(
      subRefs.map((r) => [r.line, r.role]),
      [
        [6, 'reference'],
        [14, 'definition'],
      ]
    );
    const subRefsNoDecl = localIdx.findReferencesAt(6, 17, false);
    assert.equal(subRefsNoDecl.length, 1);

    // Document Highlight: GR1 の read / write が区別されること
    const gr1Highlights = localIdx.findHighlightsAt(3, 17);
    assert.ok(gr1Highlights.some((h) => h.line === 3 && h.role === 'write'));
    assert.ok(gr1Highlights.some((h) => h.line === 5 && h.role === 'read'));

    // PrepareRename: ラベルは許可、レジスタ・命令は拒否
    assert.equal(localIdx.prepareRenameAt(3, 17), null); // GR1
    assert.equal(localIdx.prepareRenameAt(3, 8), null); // LD
    const prep = localIdx.prepareRenameAt(3, 20);
    assert.equal(prep?.name, 'VAL');

    // Rename: 検証エラー（文字長・小文字・レジスタ名・重複）
    assert.ok(localIdx.computeRenameEdits(3, 20, 'toolong99').error);
    assert.ok(localIdx.computeRenameEdits(3, 20, 'GR1').error);
    assert.ok(localIdx.computeRenameEdits(3, 20, 'IBUF').error);

    // Rename: local スコープでは MAIN 単位の VAL のみ書き換わり、SUB の VAL は維持されること
    const renameOk = localIdx.computeRenameEdits(3, 20, 'CNT');
    assert.equal(renameOk.error, undefined);
    assert.deepEqual(
      renameOk.edits.map((e) => e.line),
      [3, 5, 9]
    );

    // Folding Ranges: ヘッダ連続コメント (0..1) + START..END 2単位 (2..12, 14..19)
    const folds = getCasl2FoldingRanges(SAMPLE_MULTI_UNIT);
    assert.deepEqual(
      folds.map((f) => [f.startLine, f.endLine, f.kind]),
      [
        [2, 12, 'region'],
        [14, 19, 'region'],
        [0, 1, 'comment'],
      ]
    );
  });

  it('getCasl2Completions が文脈に応じてスニペット・全36命令・汎用レジスタ・ラベルを補完すること', () => {
    // 0列目はスニペット候補
    const zoneA = getCasl2Completions('m', 0, 1, DEFAULT_ALIGNMENT_CONFIG);
    assert.ok(zoneA.some((c) => c.label === 'start' && c.isSnippet));

    // 命令位置は全36命令
    const zoneB = getCasl2Completions('MAIN    ', 0, 8, DEFAULT_ALIGNMENT_CONFIG);
    assert.equal(zoneB.filter((c) => c.kind === 'instruction' || c.kind === 'macro').length, 36);

    // オペランド0 (LD): GR0〜GR7 のみ
    const ldOp0 = getCasl2Completions(`${SAMPLE_MULTI_UNIT}\n        LD      `, 20, 16, DEFAULT_ALIGNMENT_CONFIG);
    assert.deepEqual(
      ldOp0.map((c) => c.label),
      ['GR0', 'GR1', 'GR2', 'GR3', 'GR4', 'GR5', 'GR6', 'GR7']
    );

    // オペランド1 (LD): GR0〜GR7 + 可視ラベル
    const ldOp1 = getCasl2Completions(`${SAMPLE_MULTI_UNIT}\n        LD      GR1,`, 20, 20, DEFAULT_ALIGNMENT_CONFIG);
    assert.ok(ldOp1.some((c) => c.label === 'GR2'));
    assert.ok(ldOp1.some((c) => c.label === 'VAL'));

    // オペランド1 (ST): レジスタ除外、ラベルのみ
    const stOp1 = getCasl2Completions(`${SAMPLE_MULTI_UNIT}\n        ST      GR1,`, 20, 20, DEFAULT_ALIGNMENT_CONFIG);
    assert.equal(stOp1.some((c) => c.kind === 'register'), false);
    assert.ok(stOp1.some((c) => c.label === 'VAL'));

    // オペランド2 (指標レジスタ x): GR1〜GR7 のみ（GR0 除外）
    const idxOp = getCasl2Completions(`${SAMPLE_MULTI_UNIT}\n        ST      GR1,VAL,`, 20, 24, DEFAULT_ALIGNMENT_CONFIG);
    assert.deepEqual(
      idxOp.map((c) => c.label),
      ['GR1', 'GR2', 'GR3', 'GR4', 'GR5', 'GR6', 'GR7']
    );

    // CALL / IN / OUT は可視ラベル、RET や数値リテラル・注釈列では空
    const callOp = getCasl2Completions(`${SAMPLE_MULTI_UNIT}\n        CALL    `, 20, 16, DEFAULT_ALIGNMENT_CONFIG);
    assert.equal(callOp[0].label, 'MAIN'); // START エントリラベルが優先

    assert.deepEqual(getCasl2Completions(`${SAMPLE_MULTI_UNIT}\n        RET     `, 20, 16, DEFAULT_ALIGNMENT_CONFIG), []);
    assert.deepEqual(getCasl2Completions(`${SAMPLE_MULTI_UNIT}\n        LD      GR1,#`, 20, 21, DEFAULT_ALIGNMENT_CONFIG), []);
    assert.deepEqual(getCasl2Completions(`${SAMPLE_MULTI_UNIT}\n        LD      GR1,VAL   `, 20, 26, DEFAULT_ALIGNMENT_CONFIG), []);
    assert.deepEqual(getCasl2Completions(`${SAMPLE_MULTI_UNIT}\n        LD      GR1,VAL ; `, 20, 26, DEFAULT_ALIGNMENT_CONFIG), []);
  });

  it('getCasl2SignatureHelp が空白/Tab/カンマ位置で引数ハイライトと形式選択を返すこと', () => {
    const line = '        ADDA    GR1,GR2,GR3';
    const sig0 = getCasl2SignatureHelp(line, 0, 16); // after spaces/tab
    assert.ok(sig0);
    assert.equal(sig0.activeSignature, 0);
    assert.equal(sig0.activeParameter, 0);

    const sig1 = getCasl2SignatureHelp('        ADDA    GR1,', 0, 20);
    assert.equal(sig1?.activeParameter, 1);

    // 第2オペランドが GR2 で 2 引数のときは r1, r2 形式を優先
    const sigReg = getCasl2SignatureHelp('        ADDA    GR1,GR2', 0, 23);
    assert.equal(sigReg?.activeSignature, 1);
    assert.equal(sigReg?.activeParameter, 1);

    // 第3オペランドに入ると r, adr, x 形式に戻る
    const sigIdx = getCasl2SignatureHelp(line, 0, 24);
    assert.equal(sigIdx?.activeSignature, 0);
    assert.equal(sigIdx?.activeParameter, 2);

    // RET や注釈位置・オペランド終了後空白では null
    assert.equal(getCasl2SignatureHelp('        RET     ', 0, 16), null);
    assert.equal(getCasl2SignatureHelp('        ADDA    GR1,VAL  ', 0, 25), null);
    assert.equal(getCasl2SignatureHelp('        ADDA    GR1,VAL ; note', 0, 29), null);
  });

  it('getCasl2QuickFixes が各種診断エラーのクイックフィックスを生成すること', () => {
    const badSource = [
      'MAIN    START',
      'LD      GR1,gr2',
      '        jmp     VAL',
      '        JUMP    val',
      '        PUSH    GR1',
      '        DC      #ff',
      "        DC      'UNCLOSED",
      '        LD      GR1,\'A\'',
      'LAST    END',
    ].join('\n');

    const diags = validateCasl2Document(badSource);
    const fixes = getCasl2QuickFixes(badSource, diags, DEFAULT_ALIGNMENT_CONFIG);
    const codes = new Set(fixes.map((f) => f.diagnosticCode));

    assert.ok(codes.has('CASL2-E004'));
    assert.ok(codes.has('CASL2-E020'));
    assert.ok(codes.has('CASL2-E032'));
    assert.ok(codes.has('CASL2-E041'));
    assert.ok(codes.has('CASL2-E039'));
    assert.ok(codes.has('CASL2-W001'));
    assert.ok(codes.has('CASL2-E001'));
    assert.ok(codes.has('CASL2-E040'));
    assert.ok(codes.has('CASL2-E014'));

    const e004Fix = fixes.find((f) => f.diagnosticCode === 'CASL2-E004');
    assert.equal(e004Fix?.edits[0].newText, '        ');
    const jmpFix = fixes.find((f) => f.diagnosticCode === 'CASL2-E020');
    assert.equal(jmpFix?.edits[0].newText, 'JUMP');
    const hexFix = fixes.find((f) => f.diagnosticCode === 'CASL2-W001');
    assert.equal(hexFix?.edits[0].newText, '#00FF');
    const pushFix = fixes.find((f) => f.diagnosticCode === 'CASL2-E039');
    assert.equal(pushFix?.edits[0].newText, '0,GR1');
  });
});
