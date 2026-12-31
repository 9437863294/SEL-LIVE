import { redirect } from "next/navigation";
import { bgTabHref } from "@/lib/bank-guarantee";

/** Done on each BG's own page now. Kept for older links and notifications. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ bgId?: string }>;
}) {
  const { bgId } = await searchParams;
  redirect(
    bgId
      ? bgTabHref(bgId, "cancellations")
      : "/bank-guarantee/register",
  );
}
