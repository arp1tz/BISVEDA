"use client";

/** The Publish and Reject buttons of a staged version, or who can decide instead. */

import React from "react";
import { useConsoleUser } from "../console-session";
import { DANGER, PRIMARY } from "../ui";
import type { Decision } from "./DecisionDialog";

export function Decide({ uploadedBy, name, onDecide }: { uploadedBy: string; name: string; onDecide: (action: Decision) => void }) {
  const user = useConsoleUser();
  if (user.role === "staff") {
    return <span className="text-[11px] text-[#64748B]">An officer or administrator decides whether to publish it.</span>;
  }
  const own = user.role === "officer" && uploadedBy === user.username;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {own ? (
        <span className="text-[11px] text-[#64748B]">You uploaded this, so another officer or an admin has to publish it.</span>
      ) : (
        <button type="button" onClick={() => onDecide("publish")} className={PRIMARY} aria-label={`Publish ${name}`}>
          Publish
        </button>
      )}
      <button type="button" onClick={() => onDecide("reject")} className={DANGER} aria-label={`Reject ${name}`}>
        Reject
      </button>
    </div>
  );
}
