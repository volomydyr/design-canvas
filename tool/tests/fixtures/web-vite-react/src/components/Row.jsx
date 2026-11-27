export default function Row({ slim = false, children }) {
  return <div className={slim ? "row slim" : "row"}>{children}</div>;
}
