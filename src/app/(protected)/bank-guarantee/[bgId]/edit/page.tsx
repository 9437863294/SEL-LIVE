import BGEditRequest from "@/components/bank-guarantee/edit-request";
export default async function Page({
  params,
}: {
  params: Promise<{ bgId: string }>;
}) {
  const { bgId } = await params;
  return <BGEditRequest id={bgId} />;
}
