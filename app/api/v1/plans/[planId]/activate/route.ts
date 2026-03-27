import { NextResponse } from "next/server";
import { activatePlanHandler } from "@/src/server/api/handlers";
import { toRouteResponse, unauthorizedResponse } from "@/src/server/api/http";
import { getRequestUserId } from "@/src/server/api/request-context";

type ParamsContext = {
  params: Promise<{ planId: string }> | { planId: string };
};

export async function POST(request: Request, context: ParamsContext): Promise<NextResponse> {
  const userId = getRequestUserId(request);
  if (!userId) {
    return unauthorizedResponse();
  }

  const { planId } = await Promise.resolve(context.params);
  const result = await activatePlanHandler(userId, planId);
  return toRouteResponse(result);
}
