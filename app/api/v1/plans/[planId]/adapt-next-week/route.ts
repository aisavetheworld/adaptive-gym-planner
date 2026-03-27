import { NextResponse } from "next/server";
import { adaptNextWeekHandler } from "@/src/server/api/handlers";
import { toRouteResponse, unauthorizedResponse } from "@/src/server/api/http";
import { getRequestUserId } from "@/src/server/api/request-context";
import { adaptNextWeekSchema, parseJsonBody } from "@/src/server/api/schemas";

type ParamsContext = {
  params: Promise<{ planId: string }> | { planId: string };
};

export async function POST(request: Request, context: ParamsContext): Promise<NextResponse> {
  const userId = getRequestUserId(request);
  if (!userId) {
    return unauthorizedResponse();
  }

  const parsed = await parseJsonBody(request, adaptNextWeekSchema);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const { planId } = await Promise.resolve(context.params);
  const result = await adaptNextWeekHandler(userId, planId, parsed.data);
  return toRouteResponse(result);
}
