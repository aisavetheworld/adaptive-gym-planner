import { NextResponse } from "next/server";
import { getLlmProviderDiagnostics } from "@/src/server/llm/provider-diagnostics";

export async function GET(): Promise<NextResponse> {
  const diagnostics = getLlmProviderDiagnostics();

  return NextResponse.json(
    {
      data: {
        status: diagnostics.configOk ? "ok" : "degraded",
        timestamp: new Date().toISOString(),
        llm: diagnostics,
      },
    },
    { status: 200 },
  );
}
