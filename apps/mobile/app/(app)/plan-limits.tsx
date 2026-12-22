import { PlanLimitsSheet } from "@/features/usage/PlanLimitsSheet";
import { SheetSurface } from "@/ui";

/** Remaining share of each AI plan, from the usage the app already reads. */
export default function PlanLimitsRoute() {
  return (
    <SheetSurface>
      <PlanLimitsSheet />
    </SheetSurface>
  );
}
