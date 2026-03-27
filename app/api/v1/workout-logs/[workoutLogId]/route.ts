import { NextResponse } from "next/server";
import { patchWorkoutLogHandler } from "@/src/server/api/handlers";
import { toRouteResponse, unauthorizedResponse } from "@/src/server/api/http";
import { getRequestUserId } from "@/src/server/api/request-context";
import { parseJsonBody, patchWorkoutLogSchema } from "@/src/server/api/schemas";

type ParamsContext = {
  params: Promise<{ workoutLogId: string }> | { workoutLogId: string };
};

export async function PATCH(request: Request, context: ParamsContext): Promise<NextResponse> {
  const userId = getRequestUserId(request);
  if (!userId) {
    return unauthorizedResponse();
  }

  const parsed = await parseJsonBody(request, patchWorkoutLogSchema);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const { workoutLogId } = await Promise.resolve(context.params);
  const result = await patchWorkoutLogHandler(userId, workoutLogId, parsed.data);
  return toRouteResponse(result);
}
