"use client";

/** Keeps typed but unsaved text from being lost by accident: on reload, sign-out and moves inside the console. */

import React, { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { BUTTON, DANGER, Dialog } from "./ui";

interface Guard {
  mark: (key: string, dirty: boolean) => void;
  /** Runs `proceed` at once, or after the person agrees to lose what they typed (in `scope`, or anywhere). */
  leave: (proceed: () => void, scope?: string) => void;
}

const GuardContext = createContext<Guard | null>(null);

export function LeaveGuardProvider({ children }: { children: React.ReactNode }) {
  const dirty = useRef(new Set<string>());
  const agreed = useRef(false);
  const [pending, setPending] = useState<(() => void) | null>(null);

  const mark = useCallback((key: string, on: boolean) => {
    if (on) dirty.current.add(key);
    else dirty.current.delete(key);
  }, []);

  const leave = useCallback((proceed: () => void, scope = "") => {
    if (![...dirty.current].some((key) => key.startsWith(scope))) proceed();
    else setPending(() => proceed);
  }, []);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty.current.size && !agreed.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  return (
    <GuardContext.Provider value={{ mark, leave }}>
      {children}
      {pending && (
        <Dialog title="Leave without saving?" onClose={() => setPending(null)}>
          <p>What you typed has not been saved. If you leave now it is lost.</p>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <button type="button" autoFocus onClick={() => setPending(null)} className={BUTTON}>
              Stay here
            </button>
            <button
              type="button"
              onClick={() => {
                setPending(null);
                agreed.current = true;
                pending();
                setTimeout(() => (agreed.current = false), 2000);
              }}
              className={DANGER}
            >
              Leave and lose it
            </button>
          </div>
        </Dialog>
      )}
    </GuardContext.Provider>
  );
}

export function useLeave() {
  return useContext(GuardContext)!.leave;
}

export function useUnsaved(dirty: boolean, scope = "") {
  const key = scope + useId();
  const { mark } = useContext(GuardContext)!;
  useEffect(() => {
    mark(key, dirty);
    return () => mark(key, false);
  }, [key, dirty, mark]);
}
