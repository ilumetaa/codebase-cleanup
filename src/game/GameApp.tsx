import { useEffect, useRef, useState } from "react";
import "./smashdown.css";
import "./pixel-menu.css";
import "./inventory.css";
import "./multiplayer.css";
import { SMASHDOWN_MARKUP } from "./markup";
import { decorateMapButtons, decorateMenu, installPixelTextures } from "./pixelMenu";

let mounted = false;

function safely(step: () => void) {
  try {
    step();
  } catch (error) {
    console.warn("SMASHDOWN menu decoration skipped:", error);
  }
}

export default function GameApp() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    const element = containerRef.current;
    if (!element || mounted) return;
    mounted = true;
    safely(installPixelTextures);
    element.innerHTML = SMASHDOWN_MARKUP;
    safely(decorateMenu);
    void import("./smashdown")
      .then(({ bootSmashdown }) => {
        bootSmashdown();
        safely(decorateMapButtons);
      })
      .catch((error: unknown) => {
        console.error(error);
        safely(decorateMapButtons);
        setFailed(error instanceof Error ? error.message : String(error));
      });
  }, []);

  return (
    <>
      <div ref={containerRef} className="fixed inset-0" />
      {failed ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background p-6">
          <div className="max-w-md text-center">
            <h1 className="text-lg text-primary">SMASHDOWN FAILED TO START</h1>
            <p className="mt-4 text-[10px] leading-6 text-muted-foreground">
              This game needs WebGL. Enable hardware acceleration or try another browser, then reload.
            </p>
            <p className="mt-4 break-words text-[8px] leading-5 text-muted-foreground">{failed}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-6 border-2 border-border bg-background px-5 py-3 text-[10px] text-foreground transition-colors hover:border-primary hover:text-primary"
            >
              RELOAD
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
