import { redirect } from "next/navigation";
import { bgTabHref } from "@/lib/bank-guarantee";

export default async function Page({
  params,
}: {
  params: Promise<{ bgId: string }>;
}) {
  const { bgId } = await params;
  redirect(`${bgTabHref(bgId, "cancellations")}&start=1`);
}
