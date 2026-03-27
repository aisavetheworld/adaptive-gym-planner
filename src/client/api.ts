export type ApiEnvelope<T> = {
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
};

type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  userId?: string;
  body?: unknown;
  timeoutMs?: number;
};

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {},
): Promise<ApiEnvelope<T>> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 35000);

  try {
    const response = await fetch(path, {
      method: options.method ?? "GET",
      headers: {
        ...(options.userId ? { "x-user-id": options.userId } : {}),
        ...(options.body ? { "content-type": "application/json" } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: "no-store",
      signal: controller.signal,
    });

    const payload = (await response.json().catch(() => ({}))) as ApiEnvelope<T>;
    return payload;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return {
        error: {
          code: "NETWORK_ERROR",
          message: "Request timed out. Please retry.",
        },
      };
    }

    return {
      error: {
        code: "NETWORK_ERROR",
        message: error instanceof Error ? error.message : "Network request failed",
      },
    };
  } finally {
    clearTimeout(timeout);
  }
}
