"use client";

import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { BG_COLLECTIONS, BG_SETTINGS_PATH } from "@/lib/bank-guarantee";
import {
  normaliseBGSettings,
  type BGSettings,
} from "@/lib/bank-guarantee-config";

export const bgSettingsReference = (organizationId: string) =>
  doc(db, BG_COLLECTIONS.settings, organizationId || "default");

/**
 * Settings used to live in a single global document. Read it as a fallback so
 * existing installations migrate without losing their controls, while all new
 * writes are isolated by organization.
 */
export async function loadBGSettings(
  organizationId: string,
): Promise<BGSettings> {
  const organizationRef = bgSettingsReference(organizationId);
  const organizationSnapshot = await getDoc(organizationRef);
  if (organizationSnapshot.exists())
    return normaliseBGSettings(organizationSnapshot.data(), organizationId);
  const legacySnapshot = await getDoc(doc(db, ...BG_SETTINGS_PATH));
  return normaliseBGSettings(legacySnapshot.data(), organizationId);
}
