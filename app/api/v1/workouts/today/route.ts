import { NextResponse } from "next/server";
import { getTodayWorkoutHandler } from "@/src/server/api/handlers";
import { toRouteResponse, unauthorizedResponse } from "@/src/server/api/http";
import { getRequestUserId } from "@/src/server/api/request-context";

export async function GET(request: Request): Promise<NextResponse> {
  const userId = getRequestUserId(request);
  if (!userId) {
    return unauthorizedResponse();
  }

  const result = await getTodayWorkoutHandler(userId);
  return toRouteResponse(result);
}
