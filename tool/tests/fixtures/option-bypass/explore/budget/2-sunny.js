/* The sunny look is built into the product's CSS (.budget.look-sunny); the option draws the screen with the app's own code and selects it. */
export const option = { label: "Sunny", note: "A coin-yellow world with white pill rows" };
export const replace = "element";
export const states = {
  default: ({ app }) => {
    const screen = app.budget();
    screen.classList.add("look-sunny");
    return screen;
  },
};
