"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  UploadCloud,
  FileText,
  CheckCircle2,
  AlertCircle,
  Layers,
  Network,
  Cpu,
  ArrowRight,
  Database,
  RefreshCw,
  Clock,
  Sparkles,
  FileCheck,
} from "lucide-react";
import { adminFetch, useConsoleUser } from "./console-session";

interface IngestionRecord {
  id: string;
  standard_id: string;
  title: string;
  domain: string;
  version: string;
  doc_class: string;
  file_name: string;
  file_size_kb: number;
  chunk_count: number;
  /** document_versions.status: uploaded | processing | failed | staged | published | superseded | rejected */
  status: string;
  job_state?: string | null;
  error?: string | null;
  timestamp: string;
  ingested_by: string;
}

const STATUS_BADGE: Record<string, { label: string; cls: string; dot: string }> = {
  uploaded: { label: "Queued", cls: "bg-slate-100 text-slate-700", dot: "bg-slate-500" },
  processing: { label: "Processing", cls: "bg-blue-50 text-blue-800", dot: "bg-blue-600" },
  staged: { label: "Awaiting approval", cls: "bg-amber-50 text-[#B45309]", dot: "bg-[#B45309]" },
  published: { label: "Published", cls: "bg-emerald-50 text-[#228f4a]", dot: "bg-[#228f4a]" },
  superseded: { label: "Superseded", cls: "bg-slate-100 text-slate-500", dot: "bg-slate-400" },
  rejected: { label: "Rejected", cls: "bg-slate-100 text-slate-600", dot: "bg-slate-500" },
  failed: { label: "Failed", cls: "bg-red-50 text-[#bd2f2f]", dot: "bg-[#bd2f2f]" },
};

const DOMAIN_OPTIONS = [
  "Helmets & Head Protection",
  "Toys & Child Safety",
  "Gold & Precious Metals Hallmarking",
  "Steel & Construction Products",
  "Electrical & Electronics",
  "Food & Agricultural Products",
  "Chemicals & Fertilizers",
  "Other / General",
];

const DOC_CLASS_OPTIONS = [
  "Standard Specification",
  "Mandatory QCO Order",
  "Gazette Notification",
  "Test Method / Protocol",
  "Application / Form Guideline",
];

export function IngestionTab() {
  // Form State
  const [standardId, setStandardId] = useState("");
  const [title, setTitle] = useState("");
  const [domain, setDomain] = useState(DOMAIN_OPTIONS[0]);
  const [version, setVersion] = useState("Revision 1 (2026)");
  const [docClass, setDocClass] = useState(DOC_CLASS_OPTIONS[0]);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  // Pipeline State
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentStep, setCurrentStep] = useState<number>(0);
  const [logs, setLogs] = useState<string[]>([]);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // History State
  const [records, setRecords] = useState<IngestionRecord[]>([]);
  const [loadingRecords, setLoadingRecords] = useState(true);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const logContainerRef = useRef<HTMLDivElement>(null);

  // Fetch recent records on mount
  useEffect(() => {
    fetchRecords();
  }, []);

  // Scroll logs to bottom
  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [logs]);

  const fetchRecords = async () => {
    try {
      setLoadingRecords(true);
      const res = await adminFetch("/api/admin/ingest");
      if (res.ok) {
        const data = await res.json();
        setRecords(data.records || []);
      }
    } catch (err) {
      console.error("Failed to load ingestion records:", err);
    } finally {
      setLoadingRecords(false);
    }
  };

  const user = useConsoleUser();
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [decision, setDecision] = useState<{ ok: boolean; text: string } | null>(null);
  const decisionRef = useRef<HTMLParagraphElement>(null);

  // The pressed button goes away with the decision: move focus to the result.
  useEffect(() => {
    if (decision) decisionRef.current?.focus();
  }, [decision]);

  const decide = async (r: IngestionRecord, action: "publish" | "reject") => {
    const verb = action === "publish" ? "Publish" : "Reject";
    if (!window.confirm(`${verb} ${r.standard_id} (${r.file_name})?${action === "publish" ? " It becomes searchable in chat and replaces any earlier published edition." : ""}`)) return;
    setDecidingId(r.id);
    setDecision(null);
    try {
      const res = await adminFetch(`/api/admin/ingest/${r.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `${verb} failed (HTTP ${res.status}).`);
      setDecision({
        ok: true,
        text: action === "publish" ? `${r.standard_id} is published and searchable.` : `${r.standard_id} was rejected.`,
      });
      fetchRecords();
    } catch (err: any) {
      setDecision({ ok: false, text: err.message || `${verb} failed.` });
    } finally {
      setDecidingId(null);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setSelectedFile(file);

      // Auto-populate title or standard if filename has hints
      const name = file.name.replace(/\.[^/.]+$/, "");
      if (!title) {
        setTitle(name.replace(/_/g, " "));
      }
      const isMatch = name.match(/IS_?(\d{1,5})/i);
      if (isMatch && !standardId) {
        setStandardId(`IS ${isMatch[1]}`);
      }
    }
  };

  const addLog = (msg: string) => {
    const time = new Date().toLocaleTimeString();
    setLogs((prev) => [...prev, `[${time}] ${msg}`]);
  };

  const handleStartIngest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!standardId.trim() || !title.trim()) {
      setErrorMessage("Please enter both the Standard ID and the Document Title.");
      return;
    }

    setErrorMessage(null);
    setSuccessMessage(null);
    setIsProcessing(true);
    setProgress(5);
    setCurrentStep(1);
    setLogs([]);

    if (!selectedFile) {
      setErrorMessage("Choose a PDF file to upload.");
      setIsProcessing(false);
      return;
    }

    const fileName = selectedFile.name;
    const fileSizeKb = Math.round(selectedFile.size / 1024);

    addLog(`Uploading ${fileName} (${fileSizeKb} KB) for "${standardId}"...`);
    setProgress(30);
    setCurrentStep(1);

    try {
      // Real upload: the server checks the PDF, stores it and queues an ingest job.
      const body = new FormData();
      body.append("file", selectedFile);
      body.append("standard_id", standardId);
      body.append("title", title);
      body.append("domain", domain);
      body.append("version", version);
      body.append("doc_class", docClass);

      const res = await adminFetch("/api/admin/ingest", { method: "POST", body });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(data.error || `Upload failed (HTTP ${res.status}).`);
      }

      setProgress(100);
      setCurrentStep(2);
      addLog(`[Upload] Stored original. Ingest job ${String(data.job_id).slice(0, 8)} queued.`);
      addLog(`[Worker] Parsing, chunking and embedding are not built yet; the job will show as failed until they are.`);
      setSuccessMessage(data.message || `Uploaded ${standardId}.`);

      // Reset form
      setStandardId("");
      setTitle("");
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";

      // Refresh table
      fetchRecords();
    } catch (err: any) {
      addLog(`[ERROR] Ingestion failed: ${err.message || String(err)}`);
      setErrorMessage(err.message || "Failed to complete document ingestion.");
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col overflow-y-auto bg-[#F7F8FA] p-6 text-[#0F172A]">
      {/* Header Banner */}
      <div className="mb-6 flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-[#E5E7EB] shadow-2xs">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="h-2 w-2 rounded-full bg-[#E8710A]" />
            <span className="text-xs font-bold uppercase tracking-wider text-[#E8710A]">
              Official Document Ingestion Portal
            </span>
          </div>
          <h1 className="text-xl font-black text-[#0B2A4A] tracking-tight">
            BIS Specification &amp; Standard Ingestion
          </h1>
          <p className="text-xs text-[#64748B] mt-0.5">
            Upload new Indian Standards, QCO gazette orders, or amendments to vectorize and index into the Knowledge Base.
          </p>
        </div>

        <button
          onClick={fetchRecords}
          disabled={loadingRecords}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E7EB] bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors shadow-2xs cursor-pointer shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loadingRecords ? "animate-spin text-[#0B2A4A]" : ""}`} />
          <span>Refresh Registry</span>
        </button>
      </div>

      {/* Main Grid: Upload Form (Left) & Pipeline Visualizer (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 mb-6">
        {/* Left Column: Form */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-[#E5E7EB] p-5 shadow-2xs space-y-4">
          <h2 className="text-sm font-bold text-[#0B2A4A] flex items-center gap-2 border-b border-[#E5E7EB] pb-3">
            <UploadCloud className="h-4 w-4 text-[#0B2A4A]" />
            <span>Document Details &amp; Upload</span>
          </h2>

          <form onSubmit={handleStartIngest} className="space-y-4 text-xs">
            {/* File Dropzone */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Select Document File (.PDF, .XML, .DOCX)
              </label>
              <div
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-[#E5E7EB] hover:border-[#0B2A4A] rounded-xl p-5 text-center bg-slate-50 hover:bg-slate-100/60 transition-colors cursor-pointer"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.xml,.docx,.txt"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <UploadCloud className="h-8 w-8 text-[#0B2A4A]/60 mx-auto mb-2" />
                {selectedFile ? (
                  <div>
                    <span className="font-bold text-xs text-[#0B2A4A] block">
                      {selectedFile.name}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {(selectedFile.size / 1024).toFixed(1)} KB • Ready for extraction
                    </span>
                  </div>
                ) : (
                  <div>
                    <span className="font-semibold text-xs text-slate-700 block">
                      Click to browse or drop standard specification PDF here
                    </span>
                    <span className="text-[11px] text-slate-400">
                      Supports Official BIS Gazette copies up to 50MB
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Standard ID & Title */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Standard ID <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. IS 4151:2015"
                  value={standardId}
                  onChange={(e) => setStandardId(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono focus:outline-hidden focus:border-[#0B2A4A] focus:bg-white"
                  required
                />
              </div>

              <div className="md:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">
                  Document Title <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. Protective Helmets for Motorcycle Riders"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs focus:outline-hidden focus:border-[#0B2A4A] focus:bg-white"
                  required
                />
              </div>
            </div>

            {/* Domain & Document Class */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Domain / Category
                </label>
                <select
                  value={domain}
                  onChange={(e) => setDomain(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs focus:outline-hidden focus:border-[#0B2A4A] focus:bg-white"
                >
                  {DOMAIN_OPTIONS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Document Classification
                </label>
                <select
                  value={docClass}
                  onChange={(e) => setDocClass(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs focus:outline-hidden focus:border-[#0B2A4A] focus:bg-white"
                >
                  {DOC_CLASS_OPTIONS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Version / Revision */}
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Version / Revision Notation
              </label>
              <input
                type="text"
                placeholder="e.g. Fourth Revision (2015), Amendment 1"
                value={version}
                onChange={(e) => setVersion(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs focus:outline-hidden focus:border-[#0B2A4A] focus:bg-white"
              />
            </div>

            {/* Alerts */}
            {errorMessage && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            {successMessage && (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>{successMessage}</span>
              </div>
            )}

            {/* Action Buttons */}
            <div className="pt-2">
              <button
                type="submit"
                disabled={isProcessing}
                className="w-full py-2.5 px-4 rounded-xl bg-[#0B2A4A] hover:bg-[#081e36] text-white text-xs font-bold shadow-xs transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isProcessing ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin text-[#E8710A]" />
                    <span>Processing Ingestion Pipeline…</span>
                  </>
                ) : (
                  <>
                    <UploadCloud className="h-4 w-4 text-[#E8710A]" />
                    <span>Start Document Ingestion &amp; Indexing</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>

        {/* Right Column: Ingestion Pipeline Progress & Logs */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-[#E5E7EB] p-5 shadow-2xs flex flex-col justify-between space-y-4">
          <div>
            <h2 className="text-sm font-bold text-[#0B2A4A] flex items-center gap-2 border-b border-[#E5E7EB] pb-3">
              <Cpu className="h-4 w-4 text-[#E8710A]" />
              <span>Pipeline Stepper &amp; Indexer</span>
            </h2>

            {/* 5-Step Visualizer */}
            <div className="mt-4 space-y-3">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
                <span>Ingestion Progress</span>
                <span className="font-mono text-[#0B2A4A]">{progress}%</span>
              </div>

              {/* Progress Bar */}
              <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-linear-to-r from-[#0B2A4A] to-[#E8710A] transition-all duration-300 rounded-full"
                  style={{ width: `${progress}%` }}
                />
              </div>

              {/* Steps List */}
              <div className="space-y-2 pt-2 text-xs">
                {[
                  { step: 1, label: "Upload & file checks", icon: FileText },
                  { step: 2, label: "Parse (OCR fallback per page)", icon: Layers },
                  { step: 3, label: "Clause chunking", icon: Sparkles },
                  { step: 4, label: "Local embeddings (bge-m3)", icon: Network },
                  { step: 5, label: "Staged: awaiting officer approval", icon: Database },
                ].map((s) => {
                  const isDone = progress >= s.step * 20;
                  const isCurrent = currentStep === s.step;
                  const Icon = s.icon;
                  return (
                    <div
                      key={s.step}
                      className={`flex items-center gap-2.5 p-2 rounded-lg transition-colors ${
                        isCurrent
                          ? "bg-amber-50/70 border border-amber-200/60 text-[#0B2A4A]"
                          : isDone
                          ? "bg-emerald-50/50 text-emerald-800"
                          : "text-slate-400"
                      }`}
                    >
                      <span
                        className={`h-5 w-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 ${
                          isDone
                            ? "bg-emerald-600 text-white"
                            : isCurrent
                            ? "bg-[#E8710A] text-white animate-pulse"
                            : "bg-slate-200 text-slate-600"
                        }`}
                      >
                        {isDone ? "✓" : s.step}
                      </span>
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span className="font-medium truncate">{s.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Console Output Log */}
          <div>
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1 flex items-center justify-between">
              <span>Pipeline Log</span>
              <span className="font-mono text-[10px]">{logs.length} events</span>
            </div>
            <div
              ref={logContainerRef}
              className="h-32 bg-slate-900 rounded-xl p-3 font-mono text-[11px] text-emerald-400 overflow-y-auto leading-relaxed border border-slate-800"
            >
              {logs.length === 0 ? (
                <div className="text-slate-500 text-center py-6">
                  Pipeline idle. Click &quot;Start Document Ingestion&quot; to begin.
                </div>
              ) : (
                logs.map((l, i) => (
                  <div key={i} className="whitespace-pre-wrap">
                    {l}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Section: Ingestion History Registry */}
      <div className="bg-white rounded-2xl border border-[#E5E7EB] p-5 shadow-2xs">
        <div className="flex items-center justify-between border-b border-[#E5E7EB] pb-3 mb-4">
          <div>
            <h2 className="text-sm font-bold text-[#0B2A4A] flex items-center gap-2">
              <FileCheck className="h-4 w-4 text-[#228f4a]" />
              <span>Recently Ingested Standards Registry ({records.length})</span>
            </h2>
            <p className="text-xs text-[#64748B]">
              Active BIS documents indexed in the hybrid semantic store and knowledge graph.
            </p>
          </div>
        </div>

        {user.role === "staff" && records.some((r) => r.status === "staged") && (
          <p className="mb-3 text-xs text-[#B45309]">
            Approve (Publish) and Reject are for officers and administrators. Ask one of them to review items awaiting approval.
          </p>
        )}
        {decision && (
          <p
            ref={decisionRef}
            tabIndex={-1}
            role={decision.ok ? "status" : "alert"}
            className={`mb-3 rounded-lg border px-3 py-2 text-xs ${
              decision.ok ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-red-50 border-red-200 text-[#bd2f2f]"
            }`}
          >
            {decision.text}
          </p>
        )}

        {loadingRecords && records.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">
            Loading ingested documents history…
          </div>
        ) : records.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-400">
            No ingested documents on record yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Standard ID</th>
                  <th className="py-2.5 px-3 font-semibold">Title</th>
                  <th className="py-2.5 px-3 font-semibold">Domain</th>
                  <th className="py-2.5 px-3 font-semibold">Classification</th>
                  <th className="py-2.5 px-3 font-semibold">Chunks</th>
                  <th className="py-2.5 px-3 font-semibold">Actions</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 px-3 font-semibold">Ingested Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {records.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-2.5 px-3 font-mono font-bold text-[#0B2A4A]">
                      {r.standard_id}
                    </td>
                    <td className="py-2.5 px-3 font-medium text-slate-900 max-w-[260px] truncate" title={r.title}>
                      {r.title}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">{r.domain}</td>
                    <td className="py-2.5 px-3">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700">
                        {r.doc_class}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600">{r.chunk_count}</td>
                    <td className="py-2.5 px-3">
                      {r.status === "staged" && user.role === "staff" ? (
                        <span className="block min-w-[130px] text-[11px] text-[#64748B]">Needs an officer or administrator</span>
                      ) : r.status === "staged" ? (
                        <div className="flex flex-wrap items-center gap-1.5 min-w-[150px]">
                          {user.role === "officer" && r.ingested_by === user.username ? (
                            <span className="basis-full text-[11px] text-[#64748B]">
                              You uploaded this, so someone else has to approve it.
                            </span>
                          ) : (
                            <button
                              onClick={() => decide(r, "publish")}
                              disabled={decidingId === r.id}
                              className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-[#0B2A4A] text-white hover:bg-[#0B2A4A]/90 disabled:opacity-50 cursor-pointer"
                            >
                              Publish
                            </button>
                          )}
                          <button
                            onClick={() => decide(r, "reject")}
                            disabled={decidingId === r.id}
                            className="px-2 py-0.5 rounded-md text-[10px] font-semibold border border-[#E5E7EB] text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                          >
                            Reject
                          </button>
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      {(() => {
                        const b = STATUS_BADGE[r.status] ?? { label: r.status, cls: "bg-slate-100 text-slate-700", dot: "bg-slate-500" };
                        return (
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${b.cls}`}
                            title={r.error ?? undefined}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${b.dot}`} />
                            <span>{b.label}</span>
                          </span>
                        );
                      })()}
                      {r.status === "failed" && r.error && (
                        <div className="mt-1 max-w-[220px] text-[10px] text-[#bd2f2f] truncate" title={r.error}>
                          {r.error}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-500 font-mono text-[11px]">
                      {r.timestamp}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
