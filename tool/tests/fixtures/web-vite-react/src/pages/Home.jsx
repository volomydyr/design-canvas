import { useState } from "react";

import Button from "../components/Button.jsx";
import Chip from "../components/Chip.jsx";
import Pill from "../components/Pill.jsx";
import Row from "../components/Row.jsx";
import Sheet from "../components/Sheet.jsx";
import { loadState, money, saveState } from "../store.js";

const TABS = [
  ["spending", "Spending"],
  ["bills", "Bills"],
  ["savings", "Savings"],
];
const FILTERS = [
  ["all", "All"],
  ["food", "Food"],
  ["travel", "Travel"],
];

export default function Home() {
  const [state, setState] = useState(loadState);
  const [tab, setTab] = useState("spending");
  const [filter, setFilter] = useState("all");
  const [adding, setAdding] = useState(false);
  const [what, setWhat] = useState("");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState(false);
  const total = state.expenses.reduce((sum, one) => sum + one.amount, 0);

  const open = () => {
    setWhat("");
    setAmount("");
    setError(false);
    setAdding(true);
  };
  const save = () => {
    const value = parseFloat(amount);
    if (!(value > 0)) {
      setError(true);
      return;
    }
    const next = { ...state, expenses: [...state.expenses, { what: what || "Other", kind: "other", amount: value }] };
    saveState(next);
    setState(next);
    setAdding(false);
  };

  return (
    <section>
      <p className="section">{money(total)} spent so far</p>
      <nav className="tabs" aria-label="Sections">
        {TABS.map(([id, label]) => (
          <Chip key={id} pressed={tab === id} onClick={() => setTab(id)}>
            {label}
          </Chip>
        ))}
      </nav>

      {tab === "spending" && (
        <div>
          <div className="filters">
            {FILTERS.map(([id, label]) => (
              <Pill key={id} pressed={filter === id} onClick={() => setFilter(id)}>
                {label}
              </Pill>
            ))}
          </div>
          <p className="section">This month</p>
          <div className="list">
            {state.expenses
              .filter((one) => filter === "all" || one.kind === filter)
              .map((one, at) => (
                <Row key={at}>
                  <span>{one.what}</span>
                  <span className="amount">{money(one.amount)}</span>
                </Row>
              ))}
          </div>
          <div className="actions">
            <Button variant="primary" onClick={open}>
              Add expense
            </Button>
          </div>
        </div>
      )}

      {tab === "bills" && (
        <div>
          <p className="section">Due this month</p>
          <div className="list">
            <Row slim>
              <span>Rent</span>
              <span className="note">Due on the 1st</span>
              <span className="amount">$780.00</span>
            </Row>
            <Row slim>
              <span>Phone</span>
              <span className="note">Due on the 12th</span>
              <span className="amount">$30.00</span>
            </Row>
            <Row slim>
              <span>Internet</span>
              <span className="note">Due on the 20th</span>
              <span className="amount">$35.00</span>
            </Row>
          </div>
        </div>
      )}

      {tab === "savings" && (
        <div>
          <p className="section">Goals</p>
          <div className="list">
            <Row>
              <span>Emergency fund</span>
              <span className="note">$1,240 of $3,000</span>
            </Row>
            <Row>
              <span>Summer trip</span>
              <span className="note">$310 of $1,000</span>
            </Row>
          </div>
        </div>
      )}

      {adding && (
        <Sheet title="New expense" onClose={() => setAdding(false)}>
          <label className="label" htmlFor="what">
            What for
          </label>
          <input className="field" id="what" placeholder="Groceries" value={what} onChange={(event) => setWhat(event.target.value)} />
          <label className="label" htmlFor="amount">
            Amount
          </label>
          <input className="field" id="amount" inputMode="decimal" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} />
          {error && <p className="error">Enter an amount</p>}
          <div className="actions">
            <Button onClick={() => setAdding(false)}>Cancel</Button>
            <Button variant="primary" onClick={save}>
              Save
            </Button>
          </div>
        </Sheet>
      )}
    </section>
  );
}
