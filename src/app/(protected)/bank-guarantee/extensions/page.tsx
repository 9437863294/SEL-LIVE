import BGEntityWorkspace from "@/components/bank-guarantee/entity-workspace";
import BGLifecycleWorkspace from "@/components/bank-guarantee/lifecycle-workspace";
import { PageHeader } from "@/components/shared/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ bgId?: string; tab?: string }>;
}) {
  const { bgId, tab } = await searchParams;
  const amendments = tab === "amendments";
  return (
    <div className="space-y-4">
      <PageHeader title="Extensions & Amendments" />
      <Tabs defaultValue={amendments ? "amendments" : "extensions"}>
        <TabsList>
          <TabsTrigger value="extensions">Extensions</TabsTrigger>
          <TabsTrigger value="amendments">Amendments</TabsTrigger>
        </TabsList>
        <TabsContent value="extensions">
          <BGLifecycleWorkspace
            kind="extensions"
            initialBgId={amendments ? undefined : bgId}
            embedded
          />
        </TabsContent>
        <TabsContent value="amendments">
          <BGEntityWorkspace kind="amendments" embedded />
        </TabsContent>
      </Tabs>
    </div>
  );
}
