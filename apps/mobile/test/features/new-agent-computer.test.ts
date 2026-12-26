import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "../../src");
const src = (path: string) => readFileSync(join(root, path), "utf8");

/** docs/adr/doug-0228-new-agent-computer.md */
describe("every new agent works on a computer someone chose", () => {
  test("every screen that makes agents has a computer for them", () => {
    const makes =
      /\b(api\.agents\.create|useCreateProposedAgent|useTeamCard|useApplyTeamTemplate|useCarry|useSetXReplies|useImportMarketplaceBot|useInstallMarketplaceOperation|useImportSharedMarketplace|applyInChunks)\(/;
    const makers = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(
      (f) => /\.tsx?$/.test(f) && makes.test(src(f)),
    );
    expect(makers.length).toBeGreaterThan(7);
    expect(makers.filter((f) => !/\b(chooseComputer|useNewAgentComputer)\(/.test(src(f)))).toEqual([]);
  });

  test("Criar waits for the computer, and says it to the server", () => {
    for (const file of ["features/agents/AgentNewScreen.tsx", "features/agents/ProposalEditScreen.tsx"]) {
      expect(src(file)).toContain("computer.ready");
      expect(src(file)).toContain("machineId: computer.machineId");
      expect(src(file)).toContain("onConnect={openConnectComputer}");
    }
  });

  test("the question is one sheet at the app's root, over the first run too", () => {
    expect(src("providers/AppProviders.tsx")).toContain("<ChooseComputerHost />");
    expect(src("features/onboarding/OnboardingFlow.tsx")).toContain("await chooseComputer(orgId)");
  });
});
