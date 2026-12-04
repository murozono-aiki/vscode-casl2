import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CASL2_SNIPPETS,
  getPlaceholderDisplayText,
  renderCasl2SnippetBody,
} from '../../casl2/snippets';

function getSnippet(prefix: string) {
  const found = CASL2_SNIPPETS.find((s) => s.prefix === prefix);
  assert.ok(found, `Snippet "${prefix}" not found`);
  return found;
}

describe('snippets (spaces / tabs 切替対応の動的スニペット生成)', () => {
  it('プレースホルダ表示文字列抽出が正しく動作すること', () => {
    assert.equal(getPlaceholderDisplayText('${1:MAIN}'), 'MAIN');
    assert.equal(getPlaceholderDisplayText('${3|JZE,JNZ,JPL,JMI|}'), 'JZE');
    assert.equal(getPlaceholderDisplayText('${2}'), '');
    assert.equal(getPlaceholderDisplayText('${1:GR1},${2:GR2}'), 'GR1,GR2');
  });

  it('indentStyle: "spaces" (既定 0/8/16/32) ではタブ文字を含まず列位置が揃うこと', () => {
    const startBody = renderCasl2SnippetBody(getSnippet('start'), { indentStyle: 'spaces' });
    assert.equal(startBody.includes('\t'), false);
    assert.deepEqual(startBody.split('\n'), [
      '${1:MAIN}    START   ${2}',
      '        ${0:NOP}',
      '        RET',
      '        END',
    ]);

    const subBody = renderCasl2SnippetBody(getSnippet('sub'), { indentStyle: 'spaces' });
    assert.equal(subBody.includes('\t'), false);
    assert.deepEqual(subBody.split('\n'), [
      '${1:SUB}     RPUSH                   ; レジスタ退避',
      '        ${0:NOP}',
      '        RPOP                    ; レジスタ復元',
      '        RET',
    ]);
  });

  it('indentStyle: "tabs" (0/8/16/32, tabSize=8) では空白ではなくタブ文字で生成されること', () => {
    const startBody = renderCasl2SnippetBody(getSnippet('start'), {
      indentStyle: 'tabs',
      tabSize: 8,
    });
    assert.deepEqual(startBody.split('\n'), [
      '${1:MAIN}\tSTART\t${2}',
      '\t${0:NOP}',
      '\tRET',
      '\tEND',
    ]);

    const subBody = renderCasl2SnippetBody(getSnippet('sub'), {
      indentStyle: 'tabs',
      tabSize: 8,
    });
    assert.deepEqual(subBody.split('\n'), [
      '${1:SUB}\tRPUSH\t\t\t; レジスタ退避',
      '\t${0:NOP}',
      '\tRPOP\t\t\t; レジスタ復元',
      '\tRET',
    ]);

    const loopBody = renderCasl2SnippetBody(getSnippet('loop'), {
      indentStyle: 'tabs',
      tabSize: 8,
    });
    assert.deepEqual(loopBody.split('\n'), [
      '\tLAD\t${1:GR1},0\t\t; カウンタ初期化',
      '${2:LOOP}\tCPA\t${1:GR1},${3:=10}\t\t; 終了条件判定',
      '\tJZE\t${4:ENDLOOP}',
      '\t${0:NOP}',
      '\tLAD\t${1:GR1},1,${1:GR1}\t; カウンタ加算',
      '\tJUMP\t${2:LOOP}',
      '${4:ENDLOOP}\tNOP',
    ]);
  });

  it('カスタム commentColumn (例: 28) にも連動して生成されること', () => {
    const subBody = renderCasl2SnippetBody(getSnippet('sub'), {
      indentStyle: 'spaces',
      commentColumn: 28,
    });
    assert.equal(subBody.split('\n')[0], '${1:SUB}     RPUSH               ; レジスタ退避');
  });
});
