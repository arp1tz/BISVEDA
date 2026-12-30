"use client";

import React, { useState } from "react";
import {
  PhoneCall,
  X,
  CheckCircle2,
  AlertCircle,
  PhoneForwarded,
  ShieldCheck,
  Headphones,
  Loader2,
  Volume2,
} from "lucide-react";

interface HelplineModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialPhone?: string;
  allowContinueConversation?: boolean;
}

export function HelplineModal({
  isOpen,
  onClose,
  initialPhone = "",
  allowContinueConversation = false,
}: HelplineModalProps) {
  const [phoneNumber, setPhoneNumber] = useState(initialPhone);
  const [callMode, setCallMode] = useState<"new" | "continue">("new");
  const [loading, setLoading] = useState(false);
  const [successData, setSuccessData] = useState<{ phone: string; message: string; placed: boolean; caller_id?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    // Only allow numbers, spaces, and hyphens
    const val = e.target.value.replace(/[^\d\s-]/g, "");
    setPhoneNumber(val);
    if (error) setError(null);
  };

  const handleTriggerCall = async (e: React.FormEvent) => {
    e.preventDefault();
    const digitsOnly = phoneNumber.replace(/\D/g, "");

    // Validate 10 digits
    if (digitsOnly.length < 10) {
      setError("Please enter a valid 10-digit Indian mobile number.");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/helpline/call", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone_number: phoneNumber,
          source: "chat_modal",
          mode: callMode,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to initiate helpline call.");
      }

      setSuccessData({
        phone: data.phone,
        message: data.message || "No call was placed.",
        placed: data.placed === true,
        caller_id: data.caller_id,
      });
    } catch (err: any) {
      setError(err.message || "An unexpected error occurred. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleReset = () => {
    setSuccessData(null);
    setPhoneNumber("");
    setCallMode("new");
    setError(null);
  };

  const isValidNumber = phoneNumber.replace(/\D/g, "").length >= 10;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-200">
      <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 relative overflow-hidden">
        {/* Close Button */}
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1.5 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
          title="Close dialog"
        >
          <X className="h-5 w-5" />
        </button>

        {successData && !successData.placed ? (
          <div role="status" className="py-4 space-y-4">
            <div className="flex items-start gap-3 pr-6">
              <AlertCircle className="h-6 w-6 shrink-0 text-[#B45309]" />
              <div>
                <h3 className="text-lg font-bold text-[#0B2A4A]">No call was placed</h3>
                <p className="text-sm text-slate-700 mt-1 leading-relaxed">{successData.message}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full py-2.5 rounded-xl bg-[#0B2A4A] text-white text-xs font-bold hover:bg-[#081e36] transition-colors shadow-xs cursor-pointer"
            >
              Close
            </button>
          </div>
        ) : successData ? (
          /* Success Screen: Call Dispatched */
          <div className="text-center py-4 space-y-4">
            <div className="relative mx-auto h-20 w-20 flex items-center justify-center">
              <span className="absolute inset-0 rounded-full bg-emerald-100 animate-ping opacity-75" />
              <div className="relative h-16 w-16 rounded-full bg-emerald-600 text-white flex items-center justify-center shadow-lg">
                <PhoneForwarded className="h-8 w-8 animate-bounce" />
              </div>
            </div>

            <div>
              <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 mb-2">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Call request queued</span>
              </span>
              <h3 className="text-lg font-bold text-[#0B2A4A]">You will receive a call shortly!</h3>
              <p className="text-xs text-slate-600 mt-1 max-w-xs mx-auto">
                Calling <strong className="text-slate-900 font-mono text-sm">{successData.phone}</strong>{successData.caller_id ? <> from <strong className="text-[#0B2A4A] font-mono font-bold">{successData.caller_id}</strong></> : null}.
                Please keep your mobile phone nearby and answer when it rings.
              </p>
            </div>

            <div className="p-3.5 bg-amber-50 rounded-xl border border-amber-300 text-xs text-left flex items-start gap-2.5">
              <span className="text-xl">📱</span>
              <div className="space-y-1">
                <p className="font-bold text-amber-950 text-xs">
                  What to expect when you answer:
                </p>
                <p className="text-[11px] text-amber-900 leading-relaxed">
                  BISVEDA AI Assistant connects directly to your call. You will immediately hear the opening greeting in <strong>Hindi and English</strong>.
                </p>
                <p className="text-[11px] text-amber-800">
                  You can speak naturally in Hindi, English, Hinglish, or Marathi to ask about BIS standards, ISI marks, or gold hallmarking!
                </p>
              </div>
            </div>

            <div className="pt-2 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="w-full py-2.5 rounded-xl bg-[#0B2A4A] text-white text-xs font-bold hover:bg-[#081e36] transition-colors shadow-xs cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          /* Call Request Form */
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <div className="h-12 w-12 rounded-2xl bg-[#0B2A4A]/5 border border-[#0B2A4A]/10 text-[#0B2A4A] flex items-center justify-center shrink-0">
                <Headphones className="h-6 w-6 text-[#E8710A]" />
              </div>
              <div>
                <span className="text-[11px] font-bold text-[#E8710A]">
                  Direct voice assistance
                </span>
                <h3 className="text-base font-bold text-[#0B2A4A]">
                  Talk with BISVEDA on Call
                </h3>
                <p className="text-xs text-slate-500">
                  Request a call from the BISVEDA voice assistant.
                </p>
              </div>
            </div>

            <form onSubmit={handleTriggerCall} className="space-y-3 pt-1">
              {allowContinueConversation && (
                <div className="space-y-1.5 pb-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Call Session Context
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setCallMode("new")}
                      className={`flex flex-col text-left p-2.5 rounded-xl border text-xs transition-all cursor-pointer ${
                        callMode === "new"
                          ? "border-[#0B2A4A] bg-[#0B2A4A]/5 text-[#0B2A4A] ring-1 ring-[#0B2A4A]"
                          : "border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300"
                      }`}
                    >
                      <span className="font-bold flex items-center gap-1.5 text-xs">
                        <span className={`h-2 w-2 rounded-full ${callMode === "new" ? "bg-[#0B2A4A]" : "bg-slate-300"}`} />
                        Start new
                      </span>
                      <span className="text-[10px] text-slate-500 mt-0.5">
                        Fresh call session
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCallMode("continue")}
                      className={`flex flex-col text-left p-2.5 rounded-xl border text-xs transition-all cursor-pointer relative ${
                        callMode === "continue"
                          ? "border-[#E8710A] bg-amber-50/60 text-[#0B2A4A] ring-1 ring-[#E8710A]"
                          : "border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold flex items-center gap-1.5 text-xs">
                          <span className={`h-2 w-2 rounded-full shrink-0 ${callMode === "continue" ? "bg-[#E8710A]" : "bg-slate-300"}`} />
                          Continue
                        </span>
                        <span className="text-[9px] font-bold px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded-full border border-amber-200 shrink-0">
                          Upcoming
                        </span>
                      </div>
                      <span className="text-[10px] text-slate-500 mt-0.5">
                        From conversation
                      </span>
                    </button>
                  </div>

                  {callMode === "continue" && (
                    <div className="p-2 rounded-lg bg-amber-50/90 border border-amber-200 text-[11px] text-amber-900 leading-snug">
                      <strong>Upcoming feature:</strong> Context-passing pipeline will automatically brief the voice agent with your active chat queries and standards findings when connected.
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Your Mobile Number
                </label>
                <div className="relative flex items-center">
                  <span className="absolute left-3 font-semibold text-xs text-slate-500 font-mono">
                    🇮🇳 +91
                  </span>
                  <input
                    type="tel"
                    placeholder="98765 43210"
                    value={phoneNumber}
                    onChange={handlePhoneChange}
                    maxLength={14}
                    className="w-full pl-16 pr-9 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono text-slate-900 placeholder-slate-400 focus:outline-hidden focus:border-[#0B2A4A] focus:bg-white transition-colors"
                    autoFocus
                    required
                  />
                  {isValidNumber && (
                    <CheckCircle2 className="absolute right-3 h-4 w-4 text-emerald-600" />
                  )}
                </div>
                <span className="text-[11px] text-slate-400 mt-1 block">
                  Enter your 10-digit mobile number. It is used only for this call request.
                </span>
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3 rounded-xl bg-[#0B2A4A] hover:bg-[#081e36] text-white text-xs font-bold shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {loading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin text-[#E8710A]" />
                      <span>Initiating Outbound Call…</span>
                    </>
                  ) : (
                    <>
                      <PhoneCall className="h-4 w-4 text-[#E8710A]" />
                      <span>Request a call</span>
                    </>
                  )}
                </button>
              </div>
            </form>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
              <span className="flex items-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                <span>AI voice assistant, not a BIS officer</span>
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
