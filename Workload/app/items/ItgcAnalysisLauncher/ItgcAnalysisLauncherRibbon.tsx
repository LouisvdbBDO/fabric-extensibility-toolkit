import React from "react";
import { useTranslation } from "react-i18next";
import { History20Regular, Play20Regular } from "@fluentui/react-icons";
import { PageProps } from "../../App";
import {
  Ribbon,
  RibbonAction,
  createSaveAction,
} from "../../components/ItemEditor";
import { ITGC_VIEW_TYPES } from "./ItgcAnalysisLauncherEditor";

export interface ItgcAnalysisLauncherRibbonProps extends PageProps {
  isSaveButtonEnabled?: boolean;
  saveItemCallback: () => Promise<void>;
  activeView: string;
  onViewChange: (view: string) => void;
  isOperator: boolean;
  isOperatorLoading: boolean;
}

export function ItgcAnalysisLauncherRibbon(props: ItgcAnalysisLauncherRibbonProps) {
  const { t } = useTranslation();
  const {
    isSaveButtonEnabled,
    saveItemCallback,
    activeView,
    onViewChange,
    isOperator,
    isOperatorLoading,
  } = props;

  const saveAction = createSaveAction(saveItemCallback, !isSaveButtonEnabled);

  const runAction: RibbonAction = {
    key: "open-run",
    icon: Play20Regular,
    label: t("ItgcRibbon_RunPage_Label", "Run"),
    tooltip: t("ItgcRibbon_RunPage_Tooltip", "Open the Run Processing page"),
    onClick: () => onViewChange(ITGC_VIEW_TYPES.RUN),
    testId: "ribbon-run-btn",
    appearance: activeView === ITGC_VIEW_TYPES.RUN ? "primary" : "subtle",
  };

  const historyAction: RibbonAction = {
    key: "open-history",
    icon: History20Regular,
    label: t("ItgcRibbon_HistoryPage_Label", "History"),
    tooltip: t("ItgcRibbon_HistoryPage_Tooltip", "Open the Run History page"),
    onClick: () => onViewChange(ITGC_VIEW_TYPES.HISTORY),
    testId: "ribbon-history-btn",
    appearance: activeView === ITGC_VIEW_TYPES.HISTORY ? "primary" : "subtle",
  };

  const homeToolbarActions: RibbonAction[] = [saveAction, historyAction];

  if (!isOperatorLoading && isOperator) {
    homeToolbarActions.splice(1, 0, runAction);
  }

  return (
    <Ribbon
      homeToolbarActions={homeToolbarActions}
      additionalToolbars={[]}
    />
  );
}
