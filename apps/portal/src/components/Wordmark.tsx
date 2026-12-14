export function Wordmark({ size = 30 }: { size?: number }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/mark.svg" width={size} height={size} alt="" />
      <span className="wordmark" style={{ fontSize: size * 0.62 }}>Dial<span>Tap</span></span>
    </span>
  );
}
