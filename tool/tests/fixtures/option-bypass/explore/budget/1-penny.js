// design-canvas:bespoke a candidate look for the whole app: its parts exist nowhere in the product yet
import { look } from "../looks/kit.js";

const dir = { id: "penny", ink: "#2A1621", css: ".lk-penny .s-hero{border-radius:22px;padding:16px 18px;background:#fff}.lk-penny .s-row{padding:13px 14px}" };

export const option = { label: "Penny", note: "The logotype's pig as a friend who speaks at the moments that matter" };
export const replace = "element";
export const states = { default: ({ el }) => look(el, dir) };
