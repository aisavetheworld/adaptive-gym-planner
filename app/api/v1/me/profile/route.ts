import { NextResponse } from "next/server";
import { getProfileHandler, putProfileHandler } from "@/src/server/api/handlers";
import { toRouteResponse, unauthorizedResponse } from "@/src/server/api/http";
import { getRequestUserId } from "@/src/server/api/request-context";
import { parseJsonBody, putProfileSchema } from "@/src/server/api/schemas";

export async function GET(request: Request): Promise<NextResponse> {
  const userId = getRequestUserId(request);
  if (!userId) {
    return unauthorizedResponse();
  }

  const result = await getProfileHandler(userId);
  return toRouteResponse(result);
}

export async function PUT(request: Request): Promise<NextResponse> {
  const userId = getRequestUserId(request);
  if (!userId) {
    return unauthorizedResponse();
  }

  const parsed = await parseJsonBody(request, putProfileSchema);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const result = await putProfileHandler(userId, parsed.data);
  return toRouteResponse(result);
}
