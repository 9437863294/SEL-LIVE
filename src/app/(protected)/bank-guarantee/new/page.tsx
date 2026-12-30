import NewBGRequestForm from "@/components/bank-guarantee/new-bg-request-form";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ entry?: string }>;
}) {
  const { entry } = await searchParams;
  return (
    <NewBGRequestForm
      initialEntry={entry === "request" ? "request" : undefined}
    />
  );
}
