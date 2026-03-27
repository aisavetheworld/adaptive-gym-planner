import { prisma } from "../../lib/prisma";

export type ActivePlanSummary = {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  weeksCount: number;
  status: "ACTIVE" | "DRAFT" | "COMPLETED" | "ARCHIVED";
  currentWeekNumber: number | null;
};

export async function getActivePlanSummary(userId: string): Promise<ActivePlanSummary | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      activePlanId: true,
    },
  });

  if (!user?.activePlanId) {
    return null;
  }

  const plan = await prisma.trainingPlan.findUnique({
    where: { id: user.activePlanId },
    include: {
      weeks: {
        orderBy: {
          weekNumber: "asc",
        },
      },
    },
  });

  if (!plan) {
    return null;
  }

  const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z");
  const currentWeek = plan.weeks.find((week) => week.startDate <= today && week.endDate >= today);

  return {
    id: plan.id,
    name: plan.name,
    startDate: plan.startDate.toISOString().slice(0, 10),
    endDate: plan.endDate.toISOString().slice(0, 10),
    weeksCount: plan.weeksCount,
    status: plan.status,
    currentWeekNumber: currentWeek?.weekNumber ?? null,
  };
}
