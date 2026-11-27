export default function Sheet({ title, onClose, children }) {
  return (
    <div>
      <div className="scrim" onClick={onClose} />
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
        <h2 id="sheet-title">{title}</h2>
        {children}
      </div>
    </div>
  );
}
