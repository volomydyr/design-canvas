/* One card swapped: the summary split into what is left and what is spent, in the product's own classes. */
export const option = { label: "Split Summary", note: "What is left and what is spent side by side" };
export const replace = "element";
export const states = {
  default: () =>
    `<section class="hero"><div class="ft"><span><span class="l">Left this month</span><span class="num">$1,212</span></span><span><span class="l">Spent</span><span class="num">$1,188</span></span></div><button type="button" class="pill">Dining out is over</button></section>`,
};
