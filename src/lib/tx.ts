import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

export type DbClient = Prisma.TransactionClient | typeof prisma;

export async function withBestEffortTransaction<T>(
  run: (db: DbClient) => Promise<T>,
): Promise<T> {
  if (shouldSkipInteractiveTransactions()) {
    return run(prisma);
  }

  try {
    return await prisma.$transaction(async (tx) => run(tx));
  } catch (error) {
    if (!isInteractiveTransactionIssue(error)) {
      throw error;
    }

    return run(prisma);
  }
}

function shouldSkipInteractiveTransactions(): boolean {
  return process.env.DISABLE_INTERACTIVE_TX?.trim().toLowerCase() === "true";
}

function isInteractiveTransactionIssue(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message.toLowerCase()
      : String(error).toLowerCase();

  return (
    message.includes("transaction api error") ||
    message.includes("transaction not found") ||
    message.includes("interactive transactions are not supported") ||
    message.includes("prepared statement")
  );
}
