import { useNavigate } from "react-router";

import Button from "../components/Button.jsx";
import Row from "../components/Row.jsx";
import { loadState } from "../store.js";

export default function Settings() {
  const navigate = useNavigate();
  const exportCsv = () => {
    const lines = loadState().expenses.map((one) => `${one.what},${one.amount.toFixed(2)}`);
    const link = document.createElement("a");
    link.href = `data:text/csv;charset=utf-8,${encodeURIComponent(`What,Amount\n${lines.join("\n")}`)}`;
    link.download = "pocket.csv";
    link.click();
  };
  return (
    <section>
      <p className="section">Settings</p>
      <div className="list">
        <Row>
          <span>Currency</span>
          <span className="note">US dollar</span>
        </Row>
        <Row>
          <span>Week starts on</span>
          <span className="note">Monday</span>
        </Row>
      </div>
      <div className="actions">
        <Button onClick={() => navigate("/")}>Done</Button>
        <Button disabled>Sync with bank</Button>
      </div>
      <div className="actions">
        <button
          type="button"
          onClick={exportCsv}
          style={{ background: "none", border: 0, padding: 0, color: "#2f6f5e", font: "inherit", textDecoration: "underline", cursor: "pointer" }}
        >
          Export as CSV
        </button>
      </div>
    </section>
  );
}
