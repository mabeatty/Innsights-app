import { useSearchParams } from "react-router-dom";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import InvoicesTable from "@/components/invoices/InvoicesTable";
import DrawOverview from "@/components/draws/DrawOverview";

export default function ProjectAccounting() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get("tab") === "invoices" || searchParams.has("open") ? "invoices" : "draws";
  const setTab = (value: string) =>
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("tab", value);
      return next;
    });

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">Project Accounting</h1>
        <p className="text-sm text-muted-foreground">Draw status and invoices across every project.</p>
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="draws">Draw Overview</TabsTrigger>
          <TabsTrigger value="invoices">Invoices</TabsTrigger>
        </TabsList>
        <TabsContent value="invoices" className="mt-4"><InvoicesTable /></TabsContent>
        <TabsContent value="draws" className="mt-4"><DrawOverview /></TabsContent>
      </Tabs>
    </div>
  );
}
