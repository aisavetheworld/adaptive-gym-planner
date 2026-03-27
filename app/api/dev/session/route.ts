import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/src/lib/prisma";
import { parseJsonBody } from "@/src/server/api/schemas";

const createDevSessionSchema = z.object({
  email: z.string().trim().email(),
  name: z.string().trim().min(1).max(120).optional(),
  timezone: z.string().trim().min(1).max(120).optional(),
});

export async function POST(request: Request): Promise<NextResponse> {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json(
      {
        error: {
          code: "NOT_FOUND",
          message: "Not found",
        },
      },
      { status: 404 },
    );
  }

  const parsed = await parseJsonBody(request, createDevSessionSchema);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  try {
    const existing = await prisma.user.findUnique({
      where: { email: parsed.data.email },
      select: { id: true },
    });

    const user = existing
      ? await prisma.user.update({
          where: { email: parsed.data.email },
          data: {
            name: parsed.data.name,
            timezone: parsed.data.timezone ?? "UTC",
          },
          select: {
            id: true,
            email: true,
            name: true,
            timezone: true,
          },
        })
      : await prisma.user.create({
          data: {
            email: parsed.data.email,
            name: parsed.data.name,
            timezone: parsed.data.timezone ?? "UTC",
          },
          select: {
            id: true,
            email: true,
            name: true,
            timezone: true,
          },
        });

    return NextResponse.json({
      data: {
        userId: user.id,
        email: user.email,
        name: user.name,
        timezone: user.timezone,
        isNew: !existing,
      },
    });
  } catch (error) {
    const message =
      error instanceof Error &&
      (error.message.toLowerCase().includes("can't reach database server") ||
        error.message.toLowerCase().includes("p1001"))
        ? "Database unavailable. Check DATABASE_URL/network and retry."
        : error instanceof Error
          ? error.message
          : "Unknown error";

    const code =
      error instanceof Error &&
      (error.message.toLowerCase().includes("can't reach database server") ||
        error.message.toLowerCase().includes("p1001"))
        ? "DB_UNAVAILABLE"
        : "INTERNAL_ERROR";

    return NextResponse.json(
      {
        error: {
          code,
          message,
        },
      },
      { status: 500 },
    );
  }
}
