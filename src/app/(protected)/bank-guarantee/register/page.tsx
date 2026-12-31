import BGRegister, {
  type BGRegisterStart,
} from "@/components/bank-guarantee/bg-register";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const asked = await searchParams;
  const one = (key: keyof BGRegisterStart) =>
    typeof asked[key] === "string" ? asked[key] : undefined;
  const start: BGRegisterStart = {
    tab: one("tab"),
    show: one("show"),
    bank: one("bank"),
    project: one("project"),
    beneficiary: one("beneficiary"),
    purpose: one("purpose"),
  };
  // Another address starts afresh: the menu's own link clears what the dashboard asked for.
  return <BGRegister key={JSON.stringify(start)} start={start} />;
}
