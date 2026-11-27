export const metadata = { title: "Media Library" };

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, font: "16px/1.4 sans-serif", background: "#f4f5f7", color: "#1d2329" }}>{children}</body>
    </html>
  );
}
