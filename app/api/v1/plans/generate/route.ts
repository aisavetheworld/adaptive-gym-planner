import { NextResponse } from "next/server";
import { generatePlanHandler } from "@/src/server/api/handlers";
import { toRouteResponse, unauthorizedResponse } from "@/src/server/api/http";
import { getRequestUserId } from "@/src/server/api/request-context";
import { generatePlanSchema, parseJsonBody } from "@/src/server/api/schemas";

export async function POST(request: Request): Promise<NextResponse> {
  const userId = getRequestUserId(request);
  if (!userId) {
    return unauthorizedResponse();
  }

  const parsed = await parseJsonBody(request, generatePlanSchema);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const result = await generatePlanHandler(userId, parsed.data);
  return toRouteResponse(result);
}
