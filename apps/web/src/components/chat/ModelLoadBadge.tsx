import { useGT } from "gt-react";

export function ModelLoadBadge({
  score,
  estimated = false,
}: {
  score: number;
  estimated?: boolean;
}) {
  const gt = useGT();
  const title = estimated
    ? gt`Estimated memory load ${{ score }} at roughly four-bit weights`
    : gt`Estimated memory load ${{ score }} based on model file size`;
  return (
    <span
      aria-label={title}
      className="shrink-0 rounded-md border border-border px-1.5 py-0.5 text-xs font-semibold tabular-nums text-foreground"
      style={{
        background:
          score > 10
            ? "var(--muted)"
            : `color-mix(in oklab, #df671c ${score * 7 + 6}%, var(--card))`,
      }}
    >
      {score === 100 ? "100+" : score}
    </span>
  );
}
