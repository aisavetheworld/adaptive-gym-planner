import { NextResponse } from "next/server";
import type { ApiResult } from "../../api/contracts";

export function unauthorizedResponse(): NextResponse {
  return NextResponse.json(
    {
      error: {
        code: "UNAUTHORIZED",
        message: "Authentication required. Provide x-user-id header in development.",
      },
    },
    { status: 401 },
  );
}

export function toRouteResponse<T>(result: ApiResult<T>): NextResponse {
  if (result.error) {
    return NextResponse.json({ error: result.error }, { status: mapErrorToStatus(result.error.code) });
  }

  return NextResponse.json({ data: result.data }, { status: 200 });
}

function mapErrorToStatus(code: string): number {
  switch (code) {
    case "UNAUTHORIZED":
      return 401;
    case "PROFILE_NOT_FOUND":
    case "NOT_FOUND":
      return 404;
    case "CONFLICT":
      return 409;
    case "INSUFFICIENT_DATA":
      return 422;
    case "INTERNAL_ERROR":
      return 500;
    case "VALIDATION_ERROR":
    case "INVALID_STATUS_TRANSITION":
    case "BAD_REQUEST":
      return 400;
    default:
      return 400;
  }
}
