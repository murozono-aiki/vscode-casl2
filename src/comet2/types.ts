import { LabelScope, UninitializedFill } from '../casl2/types';
import { SymWord } from './symbolic';

export interface AssembleError {
  readonly line: number;
  readonly message: string;
}

export interface ListingEntry {
  readonly line: number;
  readonly address: number;
  readonly words: readonly number[];
  readonly source: string;
}

export interface SymbolEntry {
  readonly name: string;
  readonly address: number;
  readonly line: number;
  readonly scope: LabelScope;
  readonly unitIndex: number;
  readonly isEntry: boolean;
}

export interface AssembledProgram {
  readonly words: Uint16Array;
  readonly initializedMask: Uint8Array;
  readonly loadAddress: number;
  readonly entryAddress: number;
  readonly listing: readonly ListingEntry[];
  readonly symbols: readonly SymbolEntry[];
  readonly addressToLine: ReadonlyMap<number, number>;
  readonly executableLineToAddress: ReadonlyMap<number, number>;
  readonly errors: readonly AssembleError[];
}

export interface FlagRegister {
  readonly of: 0 | 1;
  readonly sf: 0 | 1;
  readonly zf: 0 | 1;
}

export interface CpuState {
  readonly gr: readonly number[];
  readonly sp: number;
  readonly pr: number;
  readonly fr: FlagRegister;
}

export type VmStopReason =
  | 'running'
  | 'halted'
  | 'breakpoint'
  | 'maxSteps'
  | 'illegalInstruction'
  | 'undefinedInstruction'
  | 'undefinedJump'
  | 'undefinedBranchStopped'
  | 'interrupted';

export type UndefinedBranchChoice = 'jump' | 'fallthrough' | 'stop';

export interface UndefinedBranchContext {
  readonly mnemonic: 'JMI' | 'JNZ' | 'JZE' | 'JPL' | 'JOV';
  readonly instructionAddress: number;
  readonly targetAddress: SymWord;
  readonly flagDescription: string;
}

export interface VmOptions {
  readonly uninitializedFill?: UninitializedFill;
  readonly maxSteps?: number;
  readonly randomSeed?: number;
  readonly stackBase?: number;
}

export interface Comet2IO {
  readonly readLine: () => Promise<string | null>;
  readonly writeLine: (text: string) => void;
  readonly writeWarning?: (text: string) => void;
  readonly resolveUndefinedBranch?: (
    ctx: UndefinedBranchContext
  ) => Promise<UndefinedBranchChoice>;
}

export interface BreakpointInfo {
  readonly id: number;
  readonly address: number;
}
