export default function Button({ variant = "default", type = "button", children, ...rest }) {
  return (
    <button type={type} className={variant === "primary" ? "btn primary" : "btn"} {...rest}>
      {children}
    </button>
  );
}
