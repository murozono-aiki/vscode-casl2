/**
 * IPA 参考資料「1. 命令語の構成」（COMET II 機械語命令コード定義）
 */
export const COMET2_OPCODES = {
  NOP: 0x00,
  LD_M: 0x10,
  ST: 0x11,
  LAD: 0x12,
  LD_R: 0x14,
  ADDA_M: 0x20,
  SUBA_M: 0x21,
  ADDL_M: 0x22,
  SUBL_M: 0x23,
  ADDA_R: 0x24,
  SUBA_R: 0x25,
  ADDL_R: 0x26,
  SUBL_R: 0x27,
  AND_M: 0x30,
  OR_M: 0x31,
  XOR_M: 0x32,
  AND_R: 0x34,
  OR_R: 0x35,
  XOR_R: 0x36,
  CPA_M: 0x40,
  CPL_M: 0x41,
  CPA_R: 0x44,
  CPL_R: 0x45,
  SLA: 0x50,
  SRA: 0x51,
  SLL: 0x52,
  SRL: 0x53,
  JMI: 0x61,
  JNZ: 0x62,
  JZE: 0x63,
  JUMP: 0x64,
  JPL: 0x65,
  JOV: 0x66,
  PUSH: 0x70,
  POP: 0x71,
  CALL: 0x80,
  RET: 0x81,
  SVC: 0xf0,
} as const;

export type OpcodeOperandForm =
  | 'none' // NOP, RET
  | 'r' // POP r
  | 'r1_r2' // LD/ADDA/SUBA/ADDL/SUBL/AND/OR/XOR/CPA/CPL r1, r2
  | 'r_adr_x' // LD/ST/LAD/ADDA/.../SLA/SRA/SLL/SRL r, adr [, x]
  | 'adr_x'; // JMI/JNZ/JZE/JUMP/JPL/JOV/PUSH/CALL/SVC adr [, x]

export interface OpcodeMetadata {
  readonly code: number;
  readonly mnemonic: string;
  readonly length: 1 | 2;
  readonly form: OpcodeOperandForm;
}

export const OPCODE_TABLE: readonly OpcodeMetadata[] = [
  { code: COMET2_OPCODES.NOP, mnemonic: 'NOP', length: 1, form: 'none' },
  { code: COMET2_OPCODES.LD_M, mnemonic: 'LD', length: 2, form: 'r_adr_x' },
  { code: COMET2_OPCODES.ST, mnemonic: 'ST', length: 2, form: 'r_adr_x' },
  { code: COMET2_OPCODES.LAD, mnemonic: 'LAD', length: 2, form: 'r_adr_x' },
  { code: COMET2_OPCODES.LD_R, mnemonic: 'LD', length: 1, form: 'r1_r2' },
  { code: COMET2_OPCODES.ADDA_M, mnemonic: 'ADDA', length: 2, form: 'r_adr_x' },
  { code: COMET2_OPCODES.SUBA_M, mnemonic: 'SUBA', length: 2, form: 'r_adr_x' },
  { code: COMET2_OPCODES.ADDL_M, mnemonic: 'ADDL', length: 2, form: 'r_adr_x' },
  { code: COMET2_OPCODES.SUBL_M, mnemonic: 'SUBL', length: 2, form: 'r_adr_x' },
  { code: COMET2_OPCODES.ADDA_R, mnemonic: 'ADDA', length: 1, form: 'r1_r2' },
  { code: COMET2_OPCODES.SUBA_R, mnemonic: 'SUBA', length: 1, form: 'r1_r2' },
  { code: COMET2_OPCODES.ADDL_R, mnemonic: 'ADDL', length: 1, form: 'r1_r2' },
  { code: COMET2_OPCODES.SUBL_R, mnemonic: 'SUBL', length: 1, form: 'r1_r2' },
  { code: COMET2_OPCODES.AND_M, mnemonic: 'AND', length: 2, form: 'r_adr_x' },
  { code: COMET2_OPCODES.OR_M, mnemonic: 'OR', length: 2, form: 'r_adr_x' },
  { code: COMET2_OPCODES.XOR_M, mnemonic: 'XOR', length: 2, form: 'r_adr_x' },
  { code: COMET2_OPCODES.AND_R, mnemonic: 'AND', length: 1, form: 'r1_r2' },
  { code: COMET2_OPCODES.OR_R, mnemonic: 'OR', length: 1, form: 'r1_r2' },
  { code: COMET2_OPCODES.XOR_R, mnemonic: 'XOR', length: 1, form: 'r1_r2' },
  { code: COMET2_OPCODES.CPA_M, mnemonic: 'CPA', length: 2, form: 'r_adr_x' },
  { code: COMET2_OPCODES.CPL_M, mnemonic: 'CPL', length: 2, form: 'r_adr_x' },
  { code: COMET2_OPCODES.CPA_R, mnemonic: 'CPA', length: 1, form: 'r1_r2' },
  { code: COMET2_OPCODES.CPL_R, mnemonic: 'CPL', length: 1, form: 'r1_r2' },
  { code: COMET2_OPCODES.SLA, mnemonic: 'SLA', length: 2, form: 'r_adr_x' },
  { code: COMET2_OPCODES.SRA, mnemonic: 'SRA', length: 2, form: 'r_adr_x' },
  { code: COMET2_OPCODES.SLL, mnemonic: 'SLL', length: 2, form: 'r_adr_x' },
  { code: COMET2_OPCODES.SRL, mnemonic: 'SRL', length: 2, form: 'r_adr_x' },
  { code: COMET2_OPCODES.JMI, mnemonic: 'JMI', length: 2, form: 'adr_x' },
  { code: COMET2_OPCODES.JNZ, mnemonic: 'JNZ', length: 2, form: 'adr_x' },
  { code: COMET2_OPCODES.JZE, mnemonic: 'JZE', length: 2, form: 'adr_x' },
  { code: COMET2_OPCODES.JUMP, mnemonic: 'JUMP', length: 2, form: 'adr_x' },
  { code: COMET2_OPCODES.JPL, mnemonic: 'JPL', length: 2, form: 'adr_x' },
  { code: COMET2_OPCODES.JOV, mnemonic: 'JOV', length: 2, form: 'adr_x' },
  { code: COMET2_OPCODES.PUSH, mnemonic: 'PUSH', length: 2, form: 'adr_x' },
  { code: COMET2_OPCODES.POP, mnemonic: 'POP', length: 1, form: 'r' },
  { code: COMET2_OPCODES.CALL, mnemonic: 'CALL', length: 2, form: 'adr_x' },
  { code: COMET2_OPCODES.RET, mnemonic: 'RET', length: 1, form: 'none' },
  { code: COMET2_OPCODES.SVC, mnemonic: 'SVC', length: 2, form: 'adr_x' },
];

export const OPCODE_INFO_MAP = new Map<number, OpcodeMetadata>(
  OPCODE_TABLE.map((entry) => [entry.code, entry])
);

/**
 * 第1語をエンコードする。未定義の r/r1 または x/r2 フィールドは 0 で埋める。
 */
export function encodeFirstWord(op: number, rOrR1 = 0, xOrR2 = 0): number {
  return ((op & 0xff) << 8) | ((rOrR1 & 0x0f) << 4) | (xOrR2 & 0x0f);
}

export function formatHex4(value: number): string {
  return (value & 0xffff).toString(16).toUpperCase().padStart(4, '0');
}
