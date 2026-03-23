/**
 * ItgcAnalysisLauncherEmptyView.tsx
 * ----------------------------------
 * Shown when no client folder has been selected yet.
 * Provides a welcoming call-to-action guiding the user to the Run page.
 */

import React from "react";
import { useTranslation } from "react-i18next";
import { Button, Text, makeStyles, tokens } from "@fluentui/react-components";
import { Play20Filled } from "@fluentui/react-icons";

const useStyles = makeStyles({
  root: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    height: "100%",
    gap: tokens.spacingVerticalXL,
    padding: tokens.spacingHorizontalXXXL,
    textAlign: "center",
  },
  title: {
    fontSize: tokens.fontSizeBase600,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
  },
  subtitle: {
    fontSize: tokens.fontSizeBase300,
    color: tokens.colorNeutralForeground2,
    maxWidth: "480px",
  },
});

interface ItgcAnalysisLauncherEmptyViewProps {
  onGetStarted: () => void;
}

export function ItgcAnalysisLauncherEmptyView({
  onGetStarted,
}: ItgcAnalysisLauncherEmptyViewProps) {
  const { t } = useTranslation();
  const styles = useStyles();

  return (
    <div
      className={styles.root}
      role="region"
      aria-label={t("EmptyView_AriaLabel", "Get started with ITGC Analysis Launcher")}
    >
      <Text className={styles.title}>
        {t("EmptyView_Title", "Welcome to ITGC Analysis Launcher")}
      </Text>

      <Text className={styles.subtitle}>
        {t(
          "EmptyView_Subtitle",
          "Select a client SharePoint folder, choose the analyses you want to run, and validate the required Excel files before submitting the job."
        )}
      </Text>

      <Button
        appearance="primary"
        icon={<Play20Filled />}
        size="large"
        onClick={onGetStarted}
        aria-label={t("EmptyView_GetStarted_AriaLabel", "Go to Run Processing page")}
      >
        {t("EmptyView_GetStarted_Label", "Get Started")}
      </Button>
    </div>
  );
}
