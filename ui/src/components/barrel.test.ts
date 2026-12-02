import { describe, expect, it } from "vitest";
import * as barrel from "./index";

// The barrel IS the federated `./components` expose (ADR 0059 §4): plugins
// consume it through `remoteModule("ui", "./components")`, so a silently
// dropped export breaks composed UIs at runtime. This pins the surface.
describe("components barrel (the ./components expose surface)", () => {
  it("exports the primitive set plugins compose with", () => {
    const names = Object.keys(barrel);
    for (const name of [
      "Avatar",
      "Badge",
      "Breadcrumb",
      "Button",
      "Card",
      "CardContent",
      "Checkbox",
      "Chip",
      "Dialog",
      "DialogContent",
      "DropdownMenu",
      "DropdownMenuItem",
      "Field",
      "Input",
      "InputGroup",
      "Item",
      "Label",
      "Popover",
      "PopoverContent",
      "ScrollArea",
      "Select",
      "SelectItem",
      "Separator",
      "Sheet",
      "SheetContent",
      "Skeleton",
      "Spinner",
      "Table",
      "TableCell",
      "Tabs",
      "Textarea",
      "Toggle",
      "ToggleGroup",
      "Tooltip",
      "TooltipProvider",
    ]) {
      expect(names, `${name} must stay exported from the barrel`).toContain(name);
    }
  });

  it("does not export core chrome", () => {
    const names = Object.keys(barrel);
    expect(names).not.toContain("Sidebar");
    expect(names).not.toContain("SidebarProvider");
    expect(names).not.toContain("Toaster");
  });
});
