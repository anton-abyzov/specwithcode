import { JARVIS_TONES } from "./askPersiMarkPaths";
import "./jarvisSpeechWave.css";

/** Same five bars as the Mac command bar. This indicator never opens the microphone. */
export function JarvisSpeechWave({ active = false }: { active?: boolean }) {
  return (
    <span
      aria-hidden="true"
      data-jarvis-wave={active ? "active" : "idle"}
      className="inline-flex h-7 shrink-0 items-center justify-center gap-0.5 rounded-full bg-jarvis-capsule px-2"
    >
      {[0.45, 0.78, 1, 0.62, 0.4].map((scale, i) => (
        <span
          key={i}
          className="h-4 w-0.75 rounded-full"
          style={{
            backgroundColor: i === 2 ? JARVIS_TONES.dark.activeBubble : JARVIS_TONES.dark.bubble,
            transform: `scaleY(${scale})`,
            animationDelay: `${-150 * i}ms`,
          }}
        />
      ))}
    </span>
  );
}
