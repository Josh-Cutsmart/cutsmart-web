import type { NextRequest } from "next/server";
import { loadOverview } from "@/lib/admin-overview-server";
import { adminRoute } from "@/lib/admin-server";

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  return adminRoute(request, async () => ({ ...(await loadOverview()) }));
}
