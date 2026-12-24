"use client";

import { useParams } from "next/navigation";
import { RegisterView, UnknownRegister } from "@/components/project-management/controls/register-view";
import { isControlRegisterKey } from "@/lib/project-management-controls";

/** One of the five Project Controls registers: risks, issues, NCR, safety or milestones. */
export default function ControlRegisterPage() {
  const register = String(useParams()?.register ?? "");
  // Keyed, so nothing chosen in one register is carried into the next.
  return isControlRegisterKey(register) ? <RegisterView key={register} register={register} /> : <UnknownRegister />;
}
