import React, { useEffect, useState, useCallback } from "react";
import { useParams, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { NotificationType } from "@ms-fabric/workload-client";
import { PageProps, ContextProps } from "../../App";
import {
  ItemWithDefinition,
  getWorkloadItem,
  saveWorkloadItem,
} from "../../controller/ItemCRUDController";
import { callNotificationOpen } from "../../controller/NotificationController";
import { ItemEditor, useViewNavigation } from "../../components/ItemEditor";
import { ItgcAnalysisLauncherDefinition } from "./ItgcAnalysisLauncherDefinition";
import { ItgcAnalysisLauncherEmptyView } from "./ItgcAnalysisLauncherEmptyView";
import { ItgcAnalysisLauncherRibbon } from "./ItgcAnalysisLauncherRibbon";
import { RunPage } from "./pages/RunPage";
import { HistoryPage } from "./pages/HistoryPage";
import { useIsOperator } from "../../hooks/useIsOperator";

export const ITGC_VIEW_TYPES = {
  EMPTY: "empty",
  RUN: "run",
  HISTORY: "history",
} as const;

export function ItgcAnalysisLauncherEditor(props: PageProps) {
  const { workloadClient } = props;
  const pageContext = useParams<ContextProps>();
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const { isOperator, isLoading: isOperatorLoading } = useIsOperator(workloadClient);

  const [isLoading, setIsLoading] = useState(true);
  const [item, setItem] = useState<ItemWithDefinition<ItgcAnalysisLauncherDefinition>>();
  const [currentDefinition, setCurrentDefinition] =
    useState<ItgcAnalysisLauncherDefinition>({});
  const [isDirty, setIsDirty] = useState(false);

  const loadItem = useCallback(async () => {
    if (!pageContext.itemObjectId) {
      console.log(`[ItgcEditor] Non-editor context. Path: ${pathname}`);
      setIsLoading(false);
      return;
    }

    // Skip reload if the same item is already in state.
    if (item && item.id === pageContext.itemObjectId) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    try {
      const loaded = await getWorkloadItem<ItgcAnalysisLauncherDefinition>(
        workloadClient,
        pageContext.itemObjectId
      );
      setItem(loaded);
      const def = loaded.definition ?? {};
      setCurrentDefinition(def);
    } catch (err) {
      console.error("[ItgcEditor] Failed to load item:", err);
      setItem(undefined);
    } finally {
      setIsLoading(false);
    }
  }, [item, pageContext.itemObjectId, pathname, workloadClient]);

  useEffect(() => {
    loadItem();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageContext.itemObjectId]);

  const saveItem = useCallback(async () => {
    if (!item) return;
    try {
      await saveWorkloadItem(workloadClient, {
        ...item,
        definition: currentDefinition,
      });
      setIsDirty(false);
      await callNotificationOpen(
        workloadClient,
        t("ItgcEditor_SaveSuccess", "Saved"),
        t("ItgcEditor_SaveSuccess_Msg", "ITGC Analysis Launcher configuration saved."),
        NotificationType.Success
      );
    } catch (err) {
      console.error("[ItgcEditor] Save failed:", err);
    }
  }, [currentDefinition, item, t, workloadClient]);

  const handleDefinitionChange = useCallback(
    (updated: ItgcAnalysisLauncherDefinition) => {
      setCurrentDefinition(updated);
      setIsDirty(true);
    },
    []
  );

  const EmptyViewWrapper = () => {
    const { setCurrentView } = useViewNavigation();

    return (
      <ItgcAnalysisLauncherEmptyView
        onGetStarted={() => setCurrentView(ITGC_VIEW_TYPES.RUN)}
      />
    );
  };

  const views = [
    {
      name: ITGC_VIEW_TYPES.EMPTY,
      component: <EmptyViewWrapper />,
    },
    {
      name: ITGC_VIEW_TYPES.RUN,
      component: (
        <RunPage
          workloadClient={workloadClient}
          definition={currentDefinition}
          onDefinitionChange={handleDefinitionChange}
          isOperator={isOperator}
          isOperatorLoading={isOperatorLoading}
        />
      ),
    },
    {
      name: ITGC_VIEW_TYPES.HISTORY,
      component: <HistoryPage workloadClient={workloadClient} />,
    },
  ];

  // Determine initial view based on whether item has a configured client folder
  const getInitialView = useCallback(() => {
    return currentDefinition.clientFolderUrl
      ? ITGC_VIEW_TYPES.RUN
      : ITGC_VIEW_TYPES.EMPTY;
  }, [currentDefinition.clientFolderUrl]);

  return (
    <ItemEditor
      isLoading={isLoading}
      loadingMessage={t("ItgcEditor_Loading", "Loading item...")}
      getInitialView={getInitialView}
      ribbon={(context) => (
        <ItgcAnalysisLauncherRibbon
          workloadClient={workloadClient}
          isSaveButtonEnabled={isDirty}
          saveItemCallback={saveItem}
          activeView={context.currentView ?? ITGC_VIEW_TYPES.EMPTY}
          onViewChange={context.setCurrentView}
          isOperator={isOperator}
          isOperatorLoading={isOperatorLoading}
        />
      )}
      views={views}
    />
  );
}
