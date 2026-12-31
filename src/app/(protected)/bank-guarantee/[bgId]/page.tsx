import BGDetailPage from "@/components/bank-guarantee/detail-page";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ bgId: string }>;
  searchParams: Promise<{ show?: string; start?: string }>;
}) {
  const [{ bgId }, { show, start }] = await Promise.all([params, searchParams]);
  // Another BG, or another tab asked for by a link, starts afresh.
  return (
    <BGDetailPage
      key={`${bgId} ${show ?? ""} ${start ?? ""}`}
      id={bgId}
      show={show}
      start={start === "1"}
    />
  );
}
