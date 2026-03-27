import { NextResponse } from "next/server";
import { skipWorkoutDayHandler } from "@/src/server/api/handlers";
import { toRouteResponse, unauthorizedResponse } from "@/src/server/api/http";
import { getRequestUserId } from "@/src/server/api/request-context";
import { parseJsonBody, skipWorkoutDaySchema } from "@/src/server/api/schemas";

type ParamsContext = {
  params: Promise<{ workoutDayId: string }> | { workoutDayId: string };
};

export async function POST(request: Request, context: ParamsContext): Promise<NextResponse> {
  const userId = getRequestUserId(request);
  if (!userId) {
    return unauthorizedResponse();
  }

  const parsed = await parseJsonBody(request, skipWorkoutDaySchema);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const { workoutDayId } = await Promise.resolve(context.params);
  const result = await skipWorkoutDayHandler(userId, workoutDayId, parsed.data);
  return toRouteResponse(result);
}
