const KEY = "pocket.v1";
const STARTER = {
  expenses: [
    { what: "Groceries", kind: "food", amount: 54.2 },
    { what: "Coffee", kind: "food", amount: 4.5 },
    { what: "Bus pass", kind: "travel", amount: 30 },
    { what: "Pharmacy", kind: "other", amount: 12.8 },
  ],
};
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The saved expenses, or the starter list written on a first visit. */
export function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (saved && Array.isArray(saved.expenses)) return saved;
  } catch {
    /* Unreadable: start again. */
  }
  localStorage.setItem(KEY, JSON.stringify(STARTER));
  return structuredClone(STARTER);
}
export const saveState = (state) => localStorage.setItem(KEY, JSON.stringify(state));
export const money = (value) => `$${value.toFixed(2)}`;
