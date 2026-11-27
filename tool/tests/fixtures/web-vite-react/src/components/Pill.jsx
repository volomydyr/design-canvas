export default function Pill({ pressed = false, onClick, children }) {
  return (
    <button type="button" className="pill" aria-pressed={pressed} onClick={onClick}>
      {children}
    </button>
  );
}
