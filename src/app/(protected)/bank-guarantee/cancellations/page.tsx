import BGLifecycleWorkspace from "@/components/bank-guarantee/lifecycle-workspace";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ bgId?: string }>;
}) {
  const { bgId } = await searchParams;
  return <BGLifecycleWorkspace kind="cancellations" initialBgId={bgId} />;
}
