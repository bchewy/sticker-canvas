import { useId } from "react";
import { LAB_ICONS } from "@/lib/lab-icons";

type Props = { lab: string; size?: number; className?: string };

/** The mark of the lab behind a model. Labs without one get their initial in a ring. */
export function LabIcon({ lab, size = 16, className = "" }: Props) {
  // Some marks define gradients by id; make those unique per copy so a list of
  // icons does not put duplicate ids in the page.
  const scope = useId().replace(/[^a-zA-Z0-9]/g, "");
  const icon = LAB_ICONS[lab];
  if (!icon) {
    return (
      <span
        aria-hidden
        style={{ width: size, height: size, fontSize: size * 0.6 }}
        className={`inline-flex shrink-0 items-center justify-center rounded-full border border-current font-medium uppercase leading-none opacity-70 ${className}`}
      >
        {lab[0] ?? "?"}
      </span>
    );
  }
  return (
    <svg
      role="img"
      aria-label={icon.label}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill={icon.colored ? undefined : "currentColor"}
      fillRule="evenodd"
      className={`shrink-0 ${className}`}
      // Static markup vendored in lab-icons.ts, not user content.
      dangerouslySetInnerHTML={{
        __html: icon.body.replace(/id="([^"]+)"/g, `id="${scope}-$1"`).replace(/url\(#([^)]+)\)/g, `url(#${scope}-$1)`),
      }}
    />
  );
}
