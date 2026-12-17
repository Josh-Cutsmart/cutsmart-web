import type { NextRequest } from "next/server";
import { loadActivity } from "@/lib/admin-activity-server";
import { loadDirectory } from "@/lib/admin-directory-server";
import { adminRoute } from "@/lib/admin-server";

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  return adminRoute(request, async () => {
    const directory = await loadDirectory();
    const { events } = await loadActivity(directory);
    const companies = [...directory.companies.values()].map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
    return { events, companies };
  });
}
