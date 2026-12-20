import { Canvas } from "@/components/canvas";
import { FpsMeter } from "@/components/fps-meter";

export default function Home() {
  return (
    <main className="h-full">
      <Canvas />
      <FpsMeter />
    </main>
  );
}
