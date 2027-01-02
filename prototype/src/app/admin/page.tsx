"use client";

import React, { useState } from "react";
import { GraphTab } from "@/components/admin/GraphTab";
import { NodeInspector } from "@/components/admin/NodeInspector";
import { DocumentsTab } from "@/components/admin/DocumentsTab";
import { DirectoryTab } from "@/components/admin/DirectoryTab";
import { IngestionTab } from "@/components/admin/IngestionTab";
import { ActivityTab } from "@/components/admin/ActivityTab";
import { ConsoleHeader, type ConsoleTab } from "@/components/admin/ConsoleHeader";
import { ConsoleUserGate } from "@/components/admin/console-session";
import type { GraphApiNode, GraphApiLink, GraphApiResponse } from "@/lib/knowledge/types";

export default function AdminDashboardPage() {
  return (
    <div className="flex flex-col h-dvh w-full overflow-hidden bg-white text-[#0F172A] font-sans">
      <ConsoleUserGate>
        <Console />
      </ConsoleUserGate>
    </div>
  );
}

function Console() {
  const [activeTab, setActiveTab] = useState<ConsoleTab>("graph");

  // Graph state
  const [selectedNode, setSelectedNode] = useState<GraphApiNode | null>(null);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [graphLinks, setGraphLinks] = useState<GraphApiLink[]>([]);

  const handleGraphLoaded = React.useCallback((data: GraphApiResponse) => {
    setGraphLinks(data.links || []);
  }, []);

  const handleSelectNode = (nodeOrId: GraphApiNode | string) => {
    if (typeof nodeOrId === "string") {
      const foundLink = graphLinks.find(
        (l) =>
          (typeof l.source === "object" ? (l.source as any).id : l.source) === nodeOrId ||
          (typeof l.target === "object" ? (l.target as any).id : l.target) === nodeOrId
      );
      setSelectedNode({
        id: nodeOrId,
        type: nodeOrId.split(":")[0] || "node",
        label: nodeOrId,
        degree: 1,
        props: foundLink ? { related_edge: foundLink.type } : {},
      });
    } else {
      setSelectedNode(nodeOrId);
    }
  };

  const handleFocusNode = (nodeId: string) => {
    setFocusedNodeId(nodeId);
  };

  const handleClearFocus = () => {
    setFocusedNodeId(null);
  };

  const handleOpenDocument = (docId: string) => {
    window.open(`/api/docs/${docId}`, "_blank");
  };

  return (
    <>
      <ConsoleHeader activeTab={activeTab} onSelect={setActiveTab} />

      {/* Main Tab Content */}
      <main className="flex-1 min-h-0 flex overflow-hidden relative">
        {activeTab === "graph" && (
          <div className="flex-1 flex w-full h-full overflow-hidden">
            <div className="flex-1 h-full relative">
              <GraphTab
                onSelectNode={handleSelectNode}
                selectedNodeId={selectedNode?.id}
                focusedNodeId={focusedNodeId}
                onClearFocus={handleClearFocus}
                onFocusNode={handleFocusNode}
                onGraphLoaded={handleGraphLoaded}
              />
            </div>
            <NodeInspector
              node={selectedNode}
              links={graphLinks}
              onSelectNode={handleSelectNode}
              onFocusNode={handleFocusNode}
              onOpenDocument={handleOpenDocument}
            />
          </div>
        )}

        {activeTab === "docs" && <DocumentsTab />}
        {activeTab === "ingest" && <IngestionTab />}
        {activeTab === "directory" && <DirectoryTab />}
        {activeTab === "activity" && <ActivityTab />}
      </main>
    </>
  );
}
