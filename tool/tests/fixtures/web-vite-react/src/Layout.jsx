import { Link, Outlet } from "react-router";

import { MONTHS } from "./store.js";

export default function Layout() {
  return (
    <div className="app">
      <header className="top">
        <div>
          <h1>{MONTHS[new Date().getMonth()]}</h1>
          <p className="sub">Pocket</p>
        </div>
        <Link to="/settings">Settings</Link>
      </header>
      <Outlet />
    </div>
  );
}
