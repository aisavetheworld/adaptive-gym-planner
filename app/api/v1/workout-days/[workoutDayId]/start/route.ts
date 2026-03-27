import { NextResponse } from "next/server";
import { startWorkoutHandler } from "@/src/server/api/handlers";
import { toRouteResponse, unauthorizedResponse } from "@/src/server/api/http";
import { getRequestUserId } from "@/src/server/api/request-context";

type ParamsContext = {
  params: Promise<{ workoutDayId: string }> | { workoutDayId: string };
};

export async function POST(request: Request, context: ParamsContext): Promise<NextResponse> {
  const userId = getRequestUserId(request);
  if (!userId) {
    return unauthorizedResponse();
  }

  const { workoutDayId } = await Promise.resolve(context.params);
  const result = await startWorkoutHandler(userId, workoutDayId);
  return toRouteResponse(result);
}
