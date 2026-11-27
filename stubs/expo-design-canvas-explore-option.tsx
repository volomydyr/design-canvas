/**
 * Route stub for an exploration option in an Expo Router app, at `/design-canvas/explore/<slug>/<question>/<option>?state=<state>`,
 * reached by the simulator's deep link. Expo Router requires a file here; the options are the project's own files under
 * `design-canvas/project/explore/<slug>/`, made only of the product's real components, and `design-canvas/generated/explore.tsx`
 * lists them (written by `snap.mjs --explore` and the canvas's hook). Nobody reviews this screen: the capture photographs each
 * option in each state the question map names.
 *
 * Keyed by the option, its state and the Open press (`canvasOpen`, added by the canvas's Open button), so a link with another
 * state, or a second Open of the same frame, renders anew: Expo Router keeps a mounted screen when only its params change.
 *
 * DELETE WITH: the `design-canvas/` folder.
 */
import { useLocalSearchParams } from "expo-router";
import { Text, View } from "react-native";

import { OPTIONS } from "../../../../../../design-canvas/generated/explore";

export default function DesignCanvasExploreOption() {
  const params = useLocalSearchParams<{ slug: string; question: string; option: string; state?: string; canvasOpen?: string }>();
  const key = `${params.slug}/${params.question}/${params.option}`;
  const state = String(params.state ?? "");
  const option = OPTIONS[key];
  const render = option?.states?.[state];
  if (!render) return <Text testID={`explore-missing:${key}:${state}`}>No option {key} in state {state || "(none)"}</Text>;
  /* An option that draws a part of a screen gets room around it; one that composes a whole screen (`export const page`) fills it. */
  return (
    <View key={`${key}:${state}:${params.canvasOpen ?? ""}`} testID={`explore-state:${key}:${state}`} style={{ flex: 1, padding: option.page ? 0 : 16 }}>
      {render()}
    </View>
  );
}
