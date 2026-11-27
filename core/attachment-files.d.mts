/* Types for attachment-files.mjs. */
export type Attachment = { file: string; name: string; width: number; height: number; bytes: number };
export type AttachmentExt = "png" | "jpg" | "webp" | "gif";
type Reply = { attachments?: Attachment[] } | null | undefined;
type Round = {
  attachments?: Attachment[];
  reply?: Reply;
  question?: { reply?: Reply } | null;
  /* A history round holds its answer as text; the current words hold an object with the reviewer's reply. */
  answer?: { reply?: Reply } | string | null;
};
export const MAX_ATTACHMENT_BYTES: number;
export const MAX_ATTACHMENT_NAME: number;
export const PENDING_FOLDER: string;
export const ATTACHMENT_TYPES: Record<AttachmentExt, string>;
export const ATTACHMENT_FILE: RegExp;
export const ATTACHMENT_PATH: RegExp;
export function kindOf(bytes: Uint8Array): AttachmentExt | null;
export function pictureOf(bytes: Uint8Array): { ext: AttachmentExt; type: string; width: number; height: number } | null;
export function nameProblem(name: unknown): string | null;
export function attachmentsIn(comment: (Round & { history?: Round[] }) | null | undefined): Array<{ round: number; reply: boolean; attachment: Attachment }>;
export function agentPicturesIn(comment: unknown): Attachment[];
export function attachmentFilesOf(comment: (Round & { history?: Round[] }) | null | undefined): string[];
