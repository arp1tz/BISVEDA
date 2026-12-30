"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { BookOpen, ExternalLink, FlaskConical, MessageSquare, Search } from "lucide-react";
import { AppHeader } from "@/components/chat/v9/AppHeader";
import { AppFooter } from "@/components/chat/v9/AppFooter";

export interface StandardListItem {
  id: string;
  title: string;
  year?: number;
  domain: string;
  docId: string;
  summary: string;
  clauses: string[];
  labEdition?: number;
}

const DOMAIN_LABEL: Record<string, string> = { helmets: "Helmets", toys: "Toys", gold: "Gold & Hallmarking" };
const domainLabel = (d: string) => DOMAIN_LABEL[d] ?? d;

export function StandardsBrowser({ standards }: { standards: StandardListItem[] }) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("all");

  const tabs = useMemo(() => {
    const domains = Array.from(new Set(standards.map((s) => s.domain)));
    return [
      { id: "all", label: `All (${standards.length})` },
      ...domains.map((d) => ({ id: d, label: `${domainLabel(d)} (${standards.filter((s) => s.domain === d).length})` })),
    ];
  }, [standards]);

  const shown = useMemo(() => {
    const q = search.toLowerCase().trim();
    return standards.filter(
      (s) =>
        (selected === "all" || s.domain === selected) &&
        (!q || `${s.id} ${s.year ?? ""} ${s.title} ${s.summary} ${domainLabel(s.domain)}`.toLowerCase().includes(q))
    );
  }, [standards, search, selected]);

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8FA] text-[#0F172A] font-sans">
      <AppHeader />

      <main id="main-content" className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="bg-white border border-[#E5E7EB] rounded-2xl p-6 sm:p-8 shadow-xs space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold text-[#E8710A]">
            <BookOpen className="w-4 h-4" />
            <span>Documents we hold</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#0B2A4A] tracking-tight">Indian Standards in BISVEDA</h1>
          <p className="text-sm text-[#64748B] max-w-3xl leading-relaxed">
            BISVEDA answers from these documents. Some are older editions, so check the current edition and whether
            certification is compulsory for your product on{" "}
            <a href="https://www.bis.gov.in/" target="_blank" rel="noopener noreferrer" className="text-[#0B2A4A] underline font-medium">
              bis.gov.in
            </a>
            .
          </p>

          <div className="pt-4 flex flex-col sm:flex-row items-center gap-3">
            <div className="relative w-full sm:flex-1">
              <Search className="w-4 h-4 absolute left-3.5 top-3.5 text-[#64748B]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search standards"
                placeholder="Search by number (IS 4151) or word (toys)"
                className="w-full pl-10 pr-4 py-2.5 bg-[#F7F8FA] border border-[#CBD5E1] rounded-xl text-sm focus:outline-hidden focus:border-[#0B2A4A] focus:bg-white transition-all placeholder-[#64748B]"
              />
            </div>
            <div className="flex items-center gap-1.5 w-full sm:w-auto overflow-x-auto pb-1 sm:pb-0">
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={selected === tab.id}
                  onClick={() => setSelected(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    selected === tab.id
                      ? "bg-[#0B2A4A] text-white shadow-2xs"
                      : "bg-white border border-[#CBD5E1] text-[#64748B] hover:text-[#0F172A] hover:bg-slate-50"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <p className="text-xs text-[#64748B] px-1">
          Showing <strong>{shown.length}</strong> of {standards.length} standards
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {shown.map((std) => (
            <div key={std.id} className="bg-white border border-[#E5E7EB] rounded-xl p-5 shadow-xs flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div>
                  <span className="text-xs font-bold text-[#E8710A] block">{domainLabel(std.domain)}</span>
                  <h2 className="text-lg font-bold text-[#0B2A4A] tracking-tight">
                    {std.id}
                    {std.year ? `:${std.year}` : ""}
                  </h2>
                </div>
                <h3 className="text-sm font-semibold text-slate-800 leading-snug">{std.title}</h3>
                <p className="text-sm text-[#64748B] leading-relaxed">{std.summary}</p>

                {std.labEdition && (
                  <p className="text-xs text-[#B45309] leading-relaxed">
                    BIS-recognised labs list a {std.labEdition} edition. We hold the {std.year} one.
                  </p>
                )}

                {std.clauses.length > 0 && (
                  <ul className="space-y-1 text-xs text-slate-600 pt-1">
                    {std.clauses.map((c) => (
                      <li key={c} className="flex items-start gap-1.5">
                        <span className="text-[#E8710A] font-bold">•</span>
                        <span>{c}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="pt-3 border-t border-[#E5E7EB] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Link
                    href={`/chat?q=${encodeURIComponent(`What does ${std.id} cover?`)}`}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#0B2A4A] text-white hover:bg-[#081e36] text-xs font-semibold shadow-2xs transition-colors"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>Ask in chat</span>
                  </Link>
                  <Link
                    href={`/labs?standard=${encodeURIComponent(std.id)}`}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium transition-colors"
                  >
                    <FlaskConical className="w-3.5 h-3.5 text-slate-500" />
                    <span>Labs</span>
                  </Link>
                </div>
                <a
                  href={`/api/docs/${std.docId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1 text-xs text-[#E8710A] hover:underline font-medium"
                >
                  <span>Open PDF</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          ))}
        </div>

        {shown.length === 0 && (
          <p className="text-sm text-[#64748B] text-center py-8">
            No document matches. BISVEDA holds standards on helmets, toys and gold hallmarking only.
          </p>
        )}
      </main>

      <AppFooter />
    </div>
  );
}
