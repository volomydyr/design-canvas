/* Types for note-state.mjs. */
type Reply = { option: number | null; text: string | null; at: string };
type NoteRecord = {
  kind?: string;
  consumedAt?: string | null;
  handedOffAt?: string | null;
  question?: { text: string; options?: string[]; reply?: Reply } | null;
  answer?: { text: string; options?: string[]; reply?: Reply } | null;
  history?: Array<{ question?: { text: string } }>;
  removedAt?: string;
};
type Box = { text: string; options?: string[]; reply?: Reply };
export function offerOf(comment: NoteRecord): { kind: "question" | "answer"; box: Box; waiting: boolean } | null;
export function isNote(comment: NoteRecord): boolean;
export function handedOff(comment: NoteRecord): boolean;
export function replyOf(comment: NoteRecord): Reply | null;
export function asking(comment: NoteRecord): boolean;
export function choosing(comment: NoteRecord): boolean;
export function askedThisHandOff(comment: NoteRecord & { askedFor?: string | null }): boolean;
export function handOffKey(comment: NoteRecord): string | null;
export function noteState(comment: NoteRecord): "written" | "sent" | "asked" | "worked";
export function carried<T extends NoteRecord>(comments: T[] | undefined): T[];
export function heldBackCount(comments: NoteRecord[] | undefined): number;
export function heldBackLine(count: number): string | null;
export const MAX_OPTIONS: number;
export function writtenAt(comment: NoteRecord & { createdAt?: string; history?: Array<{ at?: string }> }): string;
export function byWritten<T extends NoteRecord>(comments: T[] | undefined): T[];
export function ordinal(n: number): string;
export function plainTime(at: string): string;
