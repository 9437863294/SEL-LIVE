import BGSettingsHub from "@/components/bank-guarantee/settings-hub";

export default async function Page({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  const { section } = await params;
  return <BGSettingsHub section={section} />;
}
