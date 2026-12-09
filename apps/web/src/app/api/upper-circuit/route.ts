import { serveSnapshot } from "@/lib/snapshots";

export async function GET() {
  return serveSnapshot("upper-circuit");
}
