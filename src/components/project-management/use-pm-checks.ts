"use client";

/**
 * How firmly Project Management checks before a record moves on (Settings › Checks).
 *
 * `usePmChecks` is for what a screen shows. A save asks again with `loadPmChecks`, because a "stop"
 * somebody set while the form was open has to hold.
 */

import { useEffect, useState } from "react";
import { doc, getDocFromServer } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { PM_SETTINGS_COLLECTION } from "@/components/project-management/use-field-control";
import { PM_CHECKS_DOC_ID, STANDARD_PM_CHECKS, readPmChecks, type PmCheckLevels } from "@/lib/project-management-checks";

/** The levels as the server has them now. Throws when they cannot be read. */
export const loadPmChecks = async (): Promise<PmCheckLevels> =>
  readPmChecks((await getDocFromServer(doc(db, PM_SETTINGS_COLLECTION, PM_CHECKS_DOC_ID))).data());

export interface PmChecksState {
  /** The standard levels until the saved ones are here, or when they cannot be read. */
  checks: PmCheckLevels;
  isLoading: boolean;
}

export function usePmChecks(): PmChecksState {
  const [state, setState] = useState<PmChecksState>({ checks: STANDARD_PM_CHECKS, isLoading: true });
  useEffect(() => {
    let isStale = false;
    loadPmChecks().then(
      (checks) => {
        if (!isStale) setState({ checks, isLoading: false });
      },
      (error: unknown) => {
        console.error("Failed to load the Project Management checks:", error);
        if (!isStale) setState({ checks: STANDARD_PM_CHECKS, isLoading: false });
      },
    );
    return () => {
      isStale = true;
    };
  }, []);
  return state;
}
