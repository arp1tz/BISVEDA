"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  Award,
  ShieldCheck,
  CheckCircle2,
  FileText,
  Building,
  Sparkles,
  ArrowRight,
  ExternalLink,
  MessageSquare,
  AlertTriangle,
  HelpCircle,
} from "lucide-react";
import { AppHeader } from "@/components/chat/v9/AppHeader";
import { AppFooter } from "@/components/chat/v9/AppFooter";

interface SchemeGuide {
  id: string;
  badge: string;
  name: string;
  description: string;
  note: string;
  steps: Array<{ title: string; desc: string; form?: string }>;
  products: string[];
  ctaText: string;
  ctaQuery: string;
}

const SCHEMES: SchemeGuide[] = [
  {
    id: "scheme-i",
    badge: "ISI Mark",
    name: "ISI mark: what BISVEDA can help with",
    description:
      "BISVEDA can find the standard for a helmet or toy, explain its tests from the document, and list labs that test to it. The licence itself is applied for on Manak Online.",
    note:
      "We do not hold the documents for the ISI mark licence process, its fees, or the list of products that need compulsory certification. Check those on bis.gov.in.",
    steps: [
      {
        title: "Find the standard for your product",
        desc: "Ask in chat or open the standards list. For example, IS 4151 covers motorcycle helmets and IS 9873 covers toys.",
      },
      {
        title: "Read what the standard tests",
        desc: "Ask about mass, impact, penetration, small parts and other tests. Each answer shows the clause it came from.",
      },
      {
        title: "Find a testing lab",
        desc: "The labs page lists BIS-recognised labs from the BIS LIMS directory, with the standard each one tests to.",
      },
      {
        title: "Check a licence number format",
        desc: "Type a CM/L number or upload a photo of the label. BISVEDA reads it and shows how to check it in the BIS Care app.",
      },
      {
        title: "Apply on the official portal",
        desc: "Use Manak Online for the current licence steps, forms and fees.",
      },
    ],
    products: [
      "Motorcycle helmets (IS 4151)",
      "Industrial safety helmets (IS 2925)",
      "Toys (IS 9873 Part 1 and Part 3)",
      "Electric toys (IS 15644)",
    ],
    ctaText: "Ask about a standard",
    ctaQuery: "Which standard applies to motorcycle helmets?",
  },
  {
    id: "hallmarking",
    badge: "Hallmarking",
    name: "Gold hallmarking: what BISVEDA can help with",
    description:
      "Draft the jeweller registration form, find a hallmarking centre near you, and look up gold grades and assay methods in the standards we hold.",
    note:
      "Our gold standard is IS 1417:1999 with its amendments. Hallmarking rules, including the marks required and the HUID, have changed since then. Check the current rules on bis.gov.in.",
    steps: [
      {
        title: "Draft Form I",
        desc: "Form I is the application for a Certificate of Registration to jewellers for sale of hallmarked articles. BISVEDA fills it with you and gives you an editable Word file.",
        form: "Form I",
      },
      {
        title: "Apply on Manak Online",
        desc: "BISVEDA does not submit the form. Use Manak Online for the application and current fees.",
      },
      {
        title: "Find an Assaying and Hallmarking Centre",
        desc: "Search operative centres from the Manak Online directory by city or near your location.",
      },
      {
        title: "Understand the assay",
        desc: "IS 1418 gives the fire assay method for gold. IS 15820 sets the competence requirements for hallmarking centres.",
      },
      {
        title: "Check an HUID",
        desc: "BISVEDA checks only that the code has six letters or digits. Enter it in the BIS Care app to check the actual article.",
      },
    ],
    products: [
      "Gold grades and marking (IS 1417)",
      "Fire assay of gold (IS 1418)",
      "Hallmarking centres (IS 15820)",
      "Jeweller registration (Form I)",
    ],
    ctaText: "Draft Form I",
    ctaQuery: "I want to apply for BIS hallmarking registration for my jewellery shop",
  },
];

export default function CertificationPage() {
  const [activeTab, setActiveTab] = useState<"scheme-i" | "hallmarking">("scheme-i");

  const currentScheme = SCHEMES.find((s) => s.id === activeTab) || SCHEMES[0];

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8FA] text-[#0F172A] font-sans">
      <AppHeader />

      <main id="main-content" className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 space-y-8">
        {/* Hero Section */}
        <div className="bg-white border border-[#E5E7EB] rounded-2xl p-6 sm:p-8 shadow-xs space-y-4">
          <div className="flex items-center gap-2 text-xs font-bold text-[#E8710A] uppercase tracking-wider">
            <Award className="w-4 h-4" />
            <span>Certification help</span>
          </div>

          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#0B2A4A] tracking-tight">
            ISI mark and hallmarking
          </h1>

          <p className="text-sm text-[#64748B] max-w-3xl leading-relaxed">
            See what BISVEDA can help you with, and where to go on the official BIS sites for the rest.
          </p>

          {/* Scheme Switcher Tabs */}
          <div className="pt-2 flex items-center gap-2 border-b border-[#E5E7EB] overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveTab("scheme-i")}
              className={`pb-3 px-3 text-xs sm:text-sm font-semibold transition-all border-b-2 cursor-pointer ${
                activeTab === "scheme-i"
                  ? "text-[#0B2A4A] border-[#0B2A4A]"
                  : "text-[#64748B] border-transparent hover:text-[#0F172A]"
              }`}
            >
              ISI mark
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("hallmarking")}
              className={`pb-3 px-3 text-xs sm:text-sm font-semibold transition-all border-b-2 cursor-pointer ${
                activeTab === "hallmarking"
                  ? "text-[#0B2A4A] border-[#0B2A4A]"
                  : "text-[#64748B] border-transparent hover:text-[#0F172A]"
              }`}
            >
              Gold hallmarking
            </button>
          </div>
        </div>

        {/* Selected Scheme Details */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Flowchart & Steps */}
          <div className="lg:col-span-8 bg-white border border-[#E5E7EB] rounded-2xl p-6 sm:p-7 shadow-xs space-y-6">
            <div className="space-y-2">
              <span className="text-[11px] font-bold text-[#E8710A] uppercase tracking-wider">
                {currentScheme.badge}
              </span>
              <h2 className="text-xl font-bold text-[#0B2A4A]">
                {currentScheme.name}
              </h2>
              <p className="text-xs text-[#64748B] leading-relaxed">
                {currentScheme.description}
              </p>
            </div>

            {/* What we do not hold */}
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <strong>Please note: </strong>
                <span>{currentScheme.note}</span>
              </div>
            </div>

            {/* Step by step timeline */}
            <div className="space-y-4 pt-2">
              <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                What you can do
              </h3>

              <div className="space-y-4 relative before:absolute before:left-3 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-200">
                {currentScheme.steps.map((st, idx) => (
                  <div key={idx} className="relative pl-8 space-y-1">
                    <div className="absolute left-1 top-0.5 w-4.5 h-4.5 rounded-full bg-[#0B2A4A] text-white text-[10px] font-bold flex items-center justify-center">
                      {idx + 1}
                    </div>

                    <div className="flex items-center gap-2">
                      <h4 className="text-xs font-bold text-[#0B2A4A]">
                        {st.title}
                      </h4>
                      {st.form && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                          {st.form}
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-[#64748B] leading-relaxed">
                      {st.desc}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* CTA in chat */}
            <div className="pt-4 border-t border-[#E5E7EB] flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-[#64748B]">
                Have a question about a standard, a test or a lab?
              </div>

              <Link
                href={`/chat?q=${encodeURIComponent(currentScheme.ctaQuery)}`}
                className="flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0B2A4A] text-white hover:bg-[#081e36] text-xs font-semibold shadow-xs transition-colors"
              >
                <MessageSquare className="w-3.5 h-3.5 text-[#E8710A]" />
                <span>{currentScheme.ctaText}</span>
              </Link>
            </div>
          </div>

          {/* Right Column: Applicable Products & Key Facts */}
          <div className="lg:col-span-4 space-y-5">
            {/* Products Card */}
            <div className="bg-white border border-[#E5E7EB] rounded-2xl p-5 shadow-xs space-y-3">
              <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>Documents we hold</span>
              </h3>

              <ul className="space-y-2 text-xs text-[#0F172A]">
                {currentScheme.products.map((p, i) => (
                  <li key={i} className="flex items-start gap-2 bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                    <span className="text-[#E8710A] font-bold mt-0.5">•</span>
                    <span>{p}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Quick Links Card */}
            <div className="bg-white border border-[#E5E7EB] rounded-2xl p-5 shadow-xs space-y-3">
              <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <ExternalLink className="w-4 h-4 text-[#0B2A4A]" />
                <span>Official Portals</span>
              </h3>

              <div className="space-y-2 text-xs">
                <a
                  href="https://www.manakonline.in"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 transition-colors"
                >
                  <span className="font-semibold text-[#0B2A4A]">Manak Online Portal</span>
                  <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                </a>

                <a
                  href="https://www.services.bis.gov.in"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 transition-colors"
                >
                  <span className="font-semibold text-[#0B2A4A]">BIS Care &amp; LIMS Services</span>
                  <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                </a>

                <Link
                  href="/standards"
                  className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 transition-colors"
                >
                  <span className="font-semibold text-[#0B2A4A]">Indian Standards list</span>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                </Link>

                <Link
                  href="/labs"
                  className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 transition-colors"
                >
                  <span className="font-semibold text-[#0B2A4A]">Testing Laboratories Directory</span>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      </main>

      <AppFooter />
    </div>
  );
}
