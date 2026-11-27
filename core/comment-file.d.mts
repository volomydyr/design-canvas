/* Types for comment-file.mjs, which stays plain JavaScript so the tools can import it with no build step. */
import type { CanvasCommentFile } from "./types";

export type CommentPaths = {
  slug: string;
  json: string;
  images: string;
  imagesRel: string;
  history: string;
};

export const CONTRACT: string;
export function commentPaths(canvasDir: string, slug: string): CommentPaths;
export function highestIdIn(comments: ReadonlyArray<{ id: string }> | undefined): number;
export function nextCommentId(comments: ReadonlyArray<{ id: string }>, floor?: number): string;
export function readCommentFile(paths: CommentPaths): Promise<CanvasCommentFile>;
export function writeCommentFile(
  paths: CommentPaths,
  file: Pick<CanvasCommentFile, "comments"> & Partial<CanvasCommentFile>,
  why?: string,
  options?: WriteOptions,
): Promise<CanvasCommentFile>;
/** Who takes notes out in a write: the reviewer on the canvas (ids, or true for Clear All), or a rule (only notes never handed off). */
export type Removes = { reviewer?: string[] | true; rule?: string[] | true };
export type WriteOptions = { keepUpdatedAt?: boolean; removes?: Removes | null };
export class StaleWrite extends Error {}
export class KeptComments extends Error {
  kept: string[];
}
export function withCommentLock<T>(paths: CommentPaths, job: () => Promise<T>): Promise<T>;
export function updateCommentFile(
  paths: CommentPaths,
  change: (file: CanvasCommentFile) => Promise<(Pick<CanvasCommentFile, "comments"> & Partial<CanvasCommentFile>) | null> | (Pick<CanvasCommentFile, "comments"> & Partial<CanvasCommentFile>) | null,
  why: string | ((file: CanvasCommentFile) => string),
  options?: WriteOptions,
): Promise<CanvasCommentFile>;
export function keepPictures(paths: CommentPaths, ids: string[]): Promise<void>;
export function putPicturesBack(paths: CommentPaths, ids: string[]): Promise<void>;
export type HistoryVersion = { hash: string; at: string; why: string; comments: CanvasCommentFile["comments"] };
export function historyVersions(paths: CommentPaths): Promise<HistoryVersion[]>;
export type LostComment = {
  id: string;
  record: CanvasCommentFile["comments"][number];
  keptIn: string;
  left: { hash: string; at: string; why: string } | null;
  cause: { kind: "reviewer" | "clear-all" | "rule" | "write" | "unrecorded"; text: string };
};
export function lostComments(paths: CommentPaths, current?: CanvasCommentFile["comments"] | null): Promise<LostComment[]>;
export function insertById<T extends { id: string }>(comments: T[], records: T[]): T[];
export function commitHistory(paths: CommentPaths, why: string): Promise<void>;
export function integrityProblem(file: CanvasCommentFile | null | undefined, slug: string): string | null;
export function signedByCanvas(text: string): Promise<boolean>;
export function restoreSigned(paths: CommentPaths): Promise<{ line: string; error?: undefined } | { error: string; line?: undefined }>;
