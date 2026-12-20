import Image from "next/image";
import { ArrowUp } from "lucide-react";

export function StickerStack() {
  return (
    <button type="button" className="sticker-stack" aria-label="Upload an image" title="Choose reference images"
      onClick={() => document.getElementById("canvas-upload")?.click()}>
      {["ridge", "facade", "chrome"].map((print) => (
        <Image key={print} unoptimized loading="eager" src={`/studio/${print}.webp`}
          width={90} height={108} alt="" draggable={false} />
      ))}
      <span className="upload-arrow"><ArrowUp size={19} /></span>
    </button>
  );
}
