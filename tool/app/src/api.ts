/**
 * The server half of the prebuilt tool: the comments and shots routes the canvas's own server answers with, bundled from the
 * same core files a Next app's route stubs re-export, so the two can never answer differently.
 */
export { commentsRoute, refusal } from "../../../core/comments-route";
export { shotsRoute } from "../../../core/shots-route";
