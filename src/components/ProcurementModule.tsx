import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Gavel, ClipboardList, Building2, Truck, FileSignature } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import ContractsModule from "@/components/ContractsModule";
import TakeoffModule from "@/components/TakeoffModule";
import RoomMatrixModule from "@/components/RoomMatrixModule";
import VendorQuotesModule from "@/components/VendorQuotesModule";
import VendorDeliveriesModule from "@/components/VendorDeliveriesModule";

interface ProcurementModuleProps {
  projectId: string;
  projectName: string;
  brandId: string;
  secondaryBrandId?: string | null;
  brandNames?: Record<string, string>;
  projectType?: string;
}

export default function ProcurementModule({ projectId, projectName, brandId, secondaryBrandId, brandNames, projectType }: ProcurementModuleProps) {
  const [params] = useSearchParams();
  return (
    <Tabs defaultValue={params.get("subtab") === "contracts" ? "contracts" : "bidding"} className="mt-4">
      <TabsList>
        <TabsTrigger value="bidding" className="gap-1.5">
          <Gavel className="h-3.5 w-3.5" /> Bidding
        </TabsTrigger>
        <TabsTrigger value="contracts" className="gap-1.5">
          <FileSignature className="h-3.5 w-3.5" /> Contracts
        </TabsTrigger>
        <TabsTrigger value="deliveries" className="gap-1.5">
          <Truck className="h-3.5 w-3.5" /> Logistics
        </TabsTrigger>
        <TabsTrigger value="room-matrix" className="gap-1.5">
          <Building2 className="h-3.5 w-3.5" /> Room Matrix
        </TabsTrigger>
        <TabsTrigger value="takeoff" className="gap-1.5">
          <ClipboardList className="h-3.5 w-3.5" /> FF&E Takeoff
        </TabsTrigger>
      </TabsList>
      <TabsContent value="contracts">
        <ContractsModule projectId={projectId} projectName={projectName} />
      </TabsContent>
      <TabsContent value="bidding">
        <VendorQuotesModule projectId={projectId} projectType={projectType} />
      </TabsContent>
      <TabsContent value="deliveries">
        <VendorDeliveriesModule projectId={projectId} />
      </TabsContent>
      <TabsContent value="room-matrix">
        <RoomMatrixModule projectId={projectId} brandId={brandId} secondaryBrandId={secondaryBrandId} brandNames={brandNames} />
      </TabsContent>
      <TabsContent value="takeoff">
        <TakeoffModule projectId={projectId} projectName={projectName} brandId={brandId} secondaryBrandId={secondaryBrandId} />
      </TabsContent>
    </Tabs>
  );
}
