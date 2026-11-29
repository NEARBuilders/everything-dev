import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateUiManifest } from "everything-dev/ui/manifest-generator";

export default async function setup(): Promise<void> {
  const workspaceRoot = path.dirname(fileURLToPath(import.meta.url));
  try {
    await generateUiManifest({ workspaceRoot, pluginName: "ui" });
  } catch {
  }
}
